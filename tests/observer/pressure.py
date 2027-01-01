#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Overfill a tiny flow map and verify that traffic and tracking can recover."""
from contextlib import contextmanager, ExitStack
import json
import os
from pathlib import Path
import signal
import socket
import tempfile
import time

from netns import CLIENT, checked, network, ready, start_daemon, start_observer

SLOTS = 1024
PRELOAD = 160
BURST = 1200
RECOVERY = 3


@contextmanager
def paused(proc):
    # Freeze only our loader, leaving the TCX programs attached. The expiry
    # scan cannot race a slow CI guest while it fills the fixed-size map.
    proc.send_signal(signal.SIGSTOP)
    try:
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            result = os.waitid(os.P_PID, proc.pid, os.WSTOPPED | os.WNOHANG)
            if result is not None:
                assert result.si_status == signal.SIGSTOP
                break
            time.sleep(0.01)
        else:
            raise AssertionError("observer did not pause")
        yield
    finally:
        proc.send_signal(signal.SIGCONT)


def assert_delivery(snapshot, sent, tracked):
    # Only unrelated ARP and IPv6 control packets can appear on the private
    # veth. They are outside the TCP/UDP totals. Each of our small UDP
    # datagrams has its own socket, unique port and synchronous reply.
    stats, health = snapshot["stats"], snapshot["health"]
    assert snapshot["online"], snapshot
    counts = snapshot["dns"]
    assert counts["requests"] == counts["matched"] == tracked, snapshot
    assert counts["filtered"] == counts["unmatched"] == sent - tracked, snapshot
    assert counts["responses"] == sent and counts["timeout"] == 0, snapshot
    assert health["started"] == stats["flows"] == stats["known"] == tracked, snapshot
    assert int(stats["packets"]) == 2 * sent, snapshot
    assert health["table_full"] == stats["dropped"] == sent - tracked, snapshot
    assert stats["orphaned"] == stats["rejected"] == 0, snapshot
    assert len(snapshot["services"]) == 1, snapshot
    dns = snapshot["services"][0]
    assert dns["id"] == 2001 and dns["flows"] == tracked, snapshot
    for direction in ("up_bytes", "down_bytes"):
        # The health total includes even the packets not admitted to the
        # flow map. All requests and replies here have identical lengths.
        assert int(dns[direction]) > 0, snapshot
        assert int(dns[direction]) * sent == int(stats[direction]) * tracked, snapshot


def burst(as_client, start, count):
    # One query and one reply per unique source port. The responder is local
    # to the isolated server namespace and no DNS traffic can leave the pair.
    addr = "119.29.29.29"
    query = bytes.fromhex("123401000001000000000000") + b"\x07example\x04test\x00\x00\x01\x00\x01"
    reply = query[:2] + b"\x81\x83" + query[4:]
    with socket.socket(type=socket.SOCK_DGRAM) as server, as_client():
        server.settimeout(3)
        server.bind((addr, 53))
        for sport in range(start, start + count):
            with socket.socket(type=socket.SOCK_DGRAM) as client:
                client.settimeout(3)
                client.bind((CLIENT, sport))
                client.sendto(query, (addr, 53))
                data, peer = server.recvfrom(512)
                assert data == query and peer == (CLIENT, sport)
                server.sendto(reply, peer)
                assert client.recvfrom(512) == (reply, (addr, 53))


def memory(proc):
    # These fields have different meanings. Keep them separate and leave
    # unavailable kernel fields absent rather than reporting them as zero.
    root = Path(f"/proc/{proc.pid}")
    result = {}
    for line in (root / "status").read_text().splitlines():
        if line.startswith(("VmRSS:", "VmHWM:")):
            name, size, unit = line.split()
            assert unit == "kB"
            result[name[:-1] + "_KiB"] = int(size)
    charges = []
    for info in (root / "fdinfo").iterdir():
        for line in info.read_text().splitlines():
            if line.startswith("memlock:"):
                charges.append(int(line.split()[1]))
    if charges:
        result["fdinfo_memlock_bytes"] = sum(charges)
    return result


def main():
    if not __debug__ or os.geteuid():
        raise SystemExit("requires Linux, root and Python assertions")
    with network() as as_client, tempfile.TemporaryDirectory(prefix="fl-full-") as td, \
            ExitStack() as stack:
        state = Path(td) / "state"
        status = state / "status.json"
        daemon = start_daemon(stack, state)
        observer = start_observer(stack, state / "events.sock")
        ready(state, daemon, observer)
        # Pin only the test driver, never the observer, daemon or host.
        # Exercise more than one per-CPU counter on multi-CPU runners while
        # respecting restricted affinity masks and single-vCPU guests.
        cpus = os.sched_getaffinity(0)
        stack.callback(os.sched_setaffinity, 0, cpus)
        os.sched_setaffinity(0, {min(cpus)})
        burst(as_client, 10000, PRELOAD)
        initial = checked(status, lambda s: s["stats"]["known"] >= PRELOAD and
                          int(s["stats"]["packets"]) >= 2 * PRELOAD, daemon, observer, timeout=20)
        assert_delivery(initial, PRELOAD, PRELOAD)

        os.sched_setaffinity(0, {max(cpus)})
        with paused(observer):
            burst(as_client, 10200, BURST)
        sent = PRELOAD + BURST
        full = checked(status, lambda s: s["stats"]["known"] >= SLOTS and
                       int(s["stats"]["packets"]) >= 2 * sent, daemon, observer, timeout=20)
        assert_delivery(full, sent, SLOTS)
        # Under pressure, UDP idle entries age out after three seconds.
        # Allow another tick plus margin before probing with fresh tuples.
        idle = checked(status, lambda s: s["uptime"] >= full["uptime"] + 5 and s["age"] <= 1,
                       daemon, observer, timeout=20)
        assert_delivery(idle, sent, SLOTS)
        burst(as_client, 12000, RECOVERY)
        sent += RECOVERY
        after = checked(status, lambda s: s["stats"]["known"] >= SLOTS + RECOVERY and
                        int(s["stats"]["packets"]) >= 2 * sent, daemon, observer, timeout=20)
        assert_delivery(after, sent, SLOTS + RECOVERY)
        print(json.dumps({"profile": "tiny", "udp_round_trips": sent,
                          "sender_cpus": sorted({min(cpus), max(cpus)}),
                          "identified": after["stats"]["known"],
                          "table_full": after["health"]["table_full"],
                          "tracked_after_recovery": RECOVERY, "observer": memory(observer),
                          "daemon": memory(daemon)}, sort_keys=True))


if __name__ == "__main__":
    main()
