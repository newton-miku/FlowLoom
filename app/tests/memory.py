#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Stress real daemon tables with synthetic events. No external network access."""
from contextlib import ExitStack
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
PROFILES = {"tiny": (1024, 32, 4096), "small": (4096, 128, 8192),
            "medium": (8192, 256, 16384), "large": (65536, 1024, 81920)}
FINAL = (b'{"abi":1,"event":"final","client":"192.0.2.10","dst":"119.29.29.29",'
         b'"proto":"udp","sport":%d,"port":53,"cookie":%d,"born":%d,'
         b'"up_bytes":64,"down_bytes":128,"issued":0,"flags":0}')
FRAGMENT = (b'{"abi":1,"event":"fragment","client":"192.0.2.10","dst":"198.51.100.1",'
            b'"proto":"tcp","sport":%d,"port":443,"cookie":%d,"born":%d,'
            b'"offset":4095,"ordinal":1,"fragment":"55"}')


def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
            raise
    assert proc.returncode == 0, (proc.args, proc.returncode)


def wait_for(state, processes, predicate):
    end = time.monotonic() + 20
    status = None
    while time.monotonic() < end:
        for proc in processes:
            assert proc.poll() is None, (proc.args, proc.returncode)
        if (state / "status.json").exists():
            status = json.loads((state / "status.json").read_bytes())
            if predicate(status):
                return status
        time.sleep(0.05)
    raise AssertionError(status)


def counters(pid):
    proc = Path(f"/proc/{pid}")
    values = {}
    for name in ("status", "smaps_rollup"):
        for line in (proc / name).read_text().splitlines():
            if line.startswith(("Rss:", "Pss:", "VmHWM:", "VmSize:")):
                key, number, unit = line.split()
                assert unit == "kB"
                values[key[:-1]] = int(number)
    return values


def map_bytes(pid):
    # fdinfo reports the kernel's per-map memory estimate, not process RSS.
    maps = {}
    for path in Path(f"/proc/{pid}/fdinfo").iterdir():
        fields = dict(line.split(":", 1) for line in path.read_text().splitlines() if ":" in line)
        if "map_id" in fields and "memlock" in fields:
            maps[int(fields["map_id"])] = int(fields["memlock"])
    return sum(maps.values())


def measure(profile, observer, detail_rows):
    slots, samples, budget = PROFILES[profile]
    with tempfile.TemporaryDirectory(prefix="fl-mem-") as td, ExitStack() as stack:
        state = Path(td) / "state"
        endpoint = state / "events.sock"
        daemon = subprocess.Popen([ROOT / "app/flowloomd", "--profile", profile,
                                   "--rules", ROOT / "engine/build/services.flr",
                                   "--state-dir", state, "--interface", "lan", "--learning",
                                   "--detail-rows", detail_rows])
        stack.callback(stop, daemon)
        procs = [daemon]
        wait_for(state, procs, lambda s: s["profile"] == profile and s["rules"]["count"] > 0)
        if observer:
            loader = subprocess.Popen([ROOT / "observer/flowloom-observer", "--profile", profile,
                                       "--object", ROOT / "observer/observe.bpf.o",
                                       "--socket", endpoint, "--interface", "lan"])
            stack.callback(stop, loader)
            procs.append(loader)
            wait_for(state, procs, lambda s: s["online"] and s["health"]["observer_pid"] == loader.pid)
        # The daemon consumes and unlinks requests on its next poll tick.
        # Publish in a single rename so it never reads an empty file.
        request = state / "detail.tmp"
        request.write_bytes(b"600\n")
        request.chmod(0o600)
        request.replace(state / "detail.request")
        wait_for(state, procs, lambda s: s["detail_left"] > 0)
        idle = counters(daemon.pid)
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
            sender.settimeout(10)
            sender.connect(str(endpoint))
            # Touch the whole sample pool and deliberately exceed its capacity.
            for i in range(samples + 2):
                sender.send(FRAGMENT % (4000 + i, i + 1, 500000 + i))
            # More completed flows than the table can hold forces eviction.
            for i in range(2 * slots):
                sender.send(FINAL % (1024 + i % 64000, i + 1, 1000000 + i))
        status = wait_for(state, procs, lambda s: s["stats"]["flows"] >= 2 * slots)
        stats = status["stats"]
        assert stats["flows"] == stats["known"] == 2 * slots and not stats["rejected"], stats
        assert stats["evicted"] >= slots and stats["sample_full"] >= 1, stats
        capacity = status["detail_capacity"]
        assert status["detail_count"] == min(capacity, 2 * slots)
        details = json.loads((state / "records.json").read_bytes())
        assert len(details["rows"]) == 256 and details["evicted"] == 2 * slots - 256
        loaded = counters(daemon.pid)
        assert 0 < loaded["Rss"] <= budget, (profile, loaded, budget)
        result = dict(profile=profile, finals=stats["flows"], sample_full=stats["sample_full"],
                      detail_capacity=capacity, detail_count=status["detail_count"],
                      idle_rss_kib=idle["Rss"], loaded_rss_kib=loaded["Rss"],
                      daemon_pss_kib=loaded["Pss"], daemon_hwm_kib=loaded["VmHWM"])
        if observer:
            other = counters(loader.pid)
            result.update(observer_rss_kib=other["Rss"], observer_pss_kib=other["Pss"],
                          observer_hwm_kib=other["VmHWM"], map_bytes=map_bytes(loader.pid))
            assert result["map_bytes"] > 0, result
        print(json.dumps(result, sort_keys=True), flush=True)


def summary(path):
    """Format complete observer measurements from this run for the CI summary."""
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    if [r["profile"] for r in rows] != list(PROFILES):
        raise SystemExit("expected one observer measurement per profile in order")
    print("### Memory with TCX attached")
    print("\nLinux runner with synthetic daemon input and an idle observer. "
          "RSS includes shared pages. Map estimates are separate.\n")
    print("| Profile | Final events | Rows / capacity | Daemon RSS (KiB) | Observer RSS (KiB) | BPF memlock (bytes) |")
    print("| --- | ---: | ---: | ---: | ---: | ---: |")
    for r in rows:
        print("| {profile} | {finals:,} | {detail_count:,} / {detail_capacity:,} | "
              "{loaded_rss_kib:,} | {observer_rss_kib:,} | "
              "{map_bytes:,} |".format(**r))


def main():
    if not __debug__ or sys.platform != "linux":
        raise SystemExit("run with Python assertions on Linux")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--observer", action="store_true", help="attach real TCX in a fresh namespace")
    parser.add_argument("--profile", choices=PROFILES, action="append")
    parser.add_argument("--detail-rows", choices=["auto", *(str(256 << n) for n in range(7))],
                        help="default: fixed 256 rows, use auto to measure RAM-based sizing")
    parser.add_argument("--summary", type=Path, help="format a complete --observer JSONL report")
    args = parser.parse_args()
    if args.summary:
        if args.observer or args.profile or args.detail_rows:
            parser.error("--summary only reads a saved report")
        summary(args.summary)
        return
    if args.observer:
        if os.geteuid() or not hasattr(os, "unshare"):
            raise SystemExit("--observer requires root and Python 3.12+")
        os.unshare(0x40000000)  # CLONE_NEWNET, before any ip commands
        subprocess.run(["ip", "link", "add", "lan", "type", "veth", "peer", "name", "peer"], check=True)
        subprocess.run(["ip", "link", "set", "lan", "up"], check=True)
    for profile in args.profile or PROFILES:
        measure(profile, args.observer, args.detail_rows or "256")


if __name__ == "__main__":
    main()
