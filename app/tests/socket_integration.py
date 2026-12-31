#!/usr/bin/env python3
"""Linux AF_UNIX integration test for flowloomd with synthetic events only."""
from __future__ import annotations

import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT.parent
RULES = PROJECT / "engine" / "build" / "services.flr"
sys.path.insert(0, str(Path(__file__).parent))
from replay import check_accounting  # noqa: E402
from samples import (all_samples, health, http_flow, check_reassembly,
                     SAMPLE_FLOWS, SAMPLE_KNOWN)  # noqa: E402


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def read_clients(path: Path) -> list[list[str]]:
    return [line.split("\t") for line in path.read_text(encoding="ascii").splitlines()]


def wait_for(path: Path, predicate, timeout: float = 8.0):
    end = time.monotonic() + timeout
    last = None
    while time.monotonic() < end:
        if path.exists():
            try:
                last = read_json(path)
                if predicate(last):
                    return last
            except (OSError, json.JSONDecodeError):
                pass
        time.sleep(0.1)
    raise AssertionError(f"timed out waiting for {path}: {last}")


def send_events(sock: socket.socket, path: Path, rows: list[str]) -> None:
    for row in rows:
        sock.sendto(row.encode("ascii"), str(path))


def request_detail(state: Path, seconds: int) -> None:
    # Publish the complete request atomically, just like the rpcd backend.
    pending = state / "detail.tmp"
    pending.write_text(f"{seconds}\n", encoding="ascii")
    pending.replace(state / "detail.request")


def check_rates(state: Path, path: Path) -> None:
    """Use actual arrival intervals for the expected B/s, not sleep durations."""
    status = state / "status.json"
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
        sender.settimeout(2)

        def send(n, up, down, pid=6000):
            row = json.loads(health(pid=pid))
            row.update(packets=n, up_bytes=up, down_bytes=down)
            sender.sendto(json.dumps(row).encode("ascii"), str(path))

        def read(n):
            return wait_for(status, lambda s: s["stats"]["packets"] == str(n))

        send(100, 10000, 55000)
        baseline = read(100)
        assert baseline["online"] and baseline["rates"] == [], baseline
        time.sleep(0.7)
        send(101, 11000, 56000)
        assert len(read(101)["rates"]) == 1
        time.sleep(1.1)
        send(102, 19000, 71000)
        assert len(read(102)["rates"]) == 2
        time.sleep(0.8)
        send(103, 19000, 71000)
        current = read(103)
        points = current["rates"]
        assert len(points) == 3 and points[-1] == [0, 0, 0], current
        assert all(type(v) is int and v >= 0 for p in points for v in p), points
        assert points[0][0] > points[1][0] > 0 and points[0][1] == points[0][2] > 0, points
        elapsed = points[0][0] - points[1][0]
        assert points[1][1:] == [8000000 // elapsed, 15000000 // elapsed], points
        assert current["stats"]["accounted_up_bytes"] == baseline["stats"]["accounted_up_bytes"]
        # Changing PID with increasing totals still starts a new baseline.
        time.sleep(0.6)
        send(104, 30000, 81000, pid=6001)
        assert read(104)["rates"] == []
        time.sleep(0.6)
        send(105, 32000, 82000, pid=6001)
        assert len(read(105)["rates"]) == 1
        time.sleep(0.6)
        send(106, 10, 83000, pid=6001)
        assert read(106)["rates"] == []
        time.sleep(0.6)
        send(107, 1000, 84000, pid=6001)
        assert len(read(107)["rates"]) == 1
        stale = wait_for(status, lambda s: s["online"] is False)
        assert stale["rates"] == []
        send(108, 1000000, 5000000, pid=6001)
        resumed = read(108)
        assert resumed["online"] and resumed["rates"] == [], resumed


def check_restart(binary: Path, state: Path, previous: str) -> None:
    """Count-only mode starts a fresh mapping and tolerates write failures."""
    clients = state / "clients.tsv"
    status = state / "status.json"
    endpoint = state / "events.sock"
    # Simulate a leftover from an unclean shutdown.
    clients.write_text(f"run\t{previous}\tbr-lan\ndevice-001\t192.0.2.10\n", encoding="ascii")
    with subprocess.Popen([binary, "--state-dir", state, "--rules", RULES,
                           "--interface", "lan.2", "--mode", "count"]) as proc:
        try:
            new = wait_for(status, lambda s: bool(s.get("device_epoch")))
            epoch = new["device_epoch"]
            assert epoch != previous and not new["devices"], new
            header = ["run", epoch, "lan.2"]
            assert read_clients(clients) == [header]
            assert clients.stat().st_mode & 0o777 == 0o600
            # Make rename fail even when running as root.
            clients.unlink()
            clients.mkdir()
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
                sender.settimeout(2)
                ipv6 = http_flow("api.github.com", cookie=101, born=101,
                                 client="2001:db8::10", dst="2001:db8::20")
                send_events(sender, endpoint, [health(), *ipv6])
                seen = wait_for(status, lambda s: s["stats"]["accounted_up_bytes"] == "125")
                assert seen["online"] and seen["stats"]["flows"] == 1
                assert seen["devices"][0]["client"] == "device-001"
                assert "2001:db8::10" not in json.dumps(seen)
                assert clients.is_dir() and not list(state.glob("clients.tsv.tmp.*"))
                # The next new address triggers publication of both clients.
                clients.rmdir()
                send_events(sender, endpoint, http_flow("api.github.com", cookie=102, born=102))
                seen = wait_for(status, lambda s: s["stats"]["accounted_up_bytes"] == "250")
                assert seen["device_epoch"] == epoch and seen["stats"]["flows"] == 2
                assert [d["client"] for d in seen["devices"]] == ["device-001", "device-002"]
                assert all("ip" not in d for d in seen["devices"])
                assert read_clients(clients) == [header, ["device-001", "2001:db8::10"],
                                                 ["device-002", "192.0.2.10"]]
                assert clients.stat().st_mode & 0o777 == 0o600
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except subprocess.TimeoutExpired:
                proc.kill()
                raise
        assert proc.returncode == 0
    assert not clients.exists()


def main() -> None:
    if os.name == "nt":
        print("socket integration skipped on Windows")
        return
    binary = (Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "flowloomd").resolve()
    if not binary.exists():
        subprocess.run(["make", "-C", str(ROOT), "all"], check=True)
    if not RULES.exists():
        subprocess.run(
            [sys.executable, "-B", "tools/rulec.py", "rules/services.json", "build/services.flr"],
            cwd=PROJECT / "engine",
            check=True,
        )

    # Use a short path even in a deep CI checkout (sockaddr_un.sun_path).
    with tempfile.TemporaryDirectory(prefix="fl-") as td:
        state = Path(td) / "state"
        sock_path = state / "events.sock"
        proc = subprocess.Popen(
            [
                str(binary),
                "--state-dir",
                str(state),
                "--socket",
                str(sock_path),
                "--rules",
                str(RULES),
                "--http",
            ],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            wait_for(state / "catalog.json", lambda value: len(value["services"]) >= 100)
            # The daemon binds and chmods this socket before publishing its catalog.
            assert sock_path.is_socket() and sock_path.stat().st_mode & 0o777 == 0o600
            clients_path = state / "clients.tsv"
            assert clients_path.stat().st_mode & 0o777 == 0o600
            initial = wait_for(state / "status.json", lambda s: bool(s.get("device_epoch")))
            initial_epoch = initial["device_epoch"]
            assert read_clients(clients_path) == [["run", initial_epoch, "br-lan"]]
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
                sender.settimeout(2)
                # Details are private by default. A completed flow is counted
                # while records.json remains empty until the owner requests it.
                private_flow = http_flow("api.github.com", cookie=99, born=99, sport=50099)
                send_events(sender, sock_path, [health(), *private_flow])
                private = wait_for(
                    state / "status.json",
                    lambda value: value["stats"]["known"] >= 1
                    and value["stats"]["accounted_up_bytes"] == "125",
                )
                assert private["online"] is True, private
                assert private["device_epoch"] == initial_epoch
                assert private["devices"] == [{"client": "device-001", "flows": 1,
                                                "up_bytes": "125", "down_bytes": "240"}]
                assert "192.0.2.10" not in json.dumps(private)
                assert read_clients(clients_path) == [["run", initial_epoch, "br-lan"],
                                                      ["device-001", "192.0.2.10"]]
                first_map = clients_path.stat()
                assert first_map.st_mode & 0o777 == 0o600
                assert private["rates"] == [], private
                check_accounting(private, [], extra_known=(125, 240))
                private_records = wait_for(state / "records.json", lambda value: True)
                assert private_records["rows"] == [], private_records

                # The request is owner-only and consumed by flowloomd. Details
                # become visible for this short-lived lease.
                request_detail(state, 600)
                # The daemon handles requests on its 200 ms poll tick. The
                # monotonic second can advance before the first status write.
                wait_for(state / "status.json",
                         lambda value: 0 < value["detail_left"] <= 600)
                send_events(sender, sock_path, all_samples())
                # A malformed datagram must be rejected and must not create a row.
                sender.sendto(b'{"abi":1,"event":"bogus"}', str(sock_path))
                # A restarted observer changes its PID and must refresh health
                # without invalidating already-finalized records.
                sender.sendto(health(pid=4343).encode("ascii"), str(sock_path))

            status = wait_for(
                state / "status.json",
                lambda value: value["stats"]["flows"] >= SAMPLE_FLOWS + 1
                and value["health"]["observer_pid"] == 4343,
            )
            # A new observer PID and repeated flows for the same address
            # do not change the daemon's epoch or rewrite the mapping.
            assert status["device_epoch"] == initial_epoch
            assert clients_path.stat().st_mtime_ns == first_map.st_mtime_ns
            records = read_json(state / "records.json")
            assert len(records["rows"]) == SAMPLE_FLOWS, records
            check_reassembly(records["rows"])
            assert all(row["sport"] != 50099 for row in records["rows"]), records
            names = {row["name"] for row in records["rows"]}
            assert {"GitHub", "飞书", "豆包", "腾讯云 DNSPod", "阿里云公共 DNS"} <= names, records
            reasons = {row["reason"] for row in records["rows"] if not row["name"]}
            assert reasons == {"no_rule", "duplicate_ordinal", "overlap_conflict",
                               "truncated", "budget"}, records
            assert any(row["host"] == "subdomain.github.com" and row["reason"] == "no_rule"
                       for row in records["rows"]), records
            assert any(row["dst"] == "223.5.5.5" and row["name"] == "阿里云公共 DNS"
                       for row in records["rows"]), records
            assert status["stats"]["packets"] == "12", status
            assert status["health"]["observer_pid"] == 4343, status
            assert status["stats"]["flows"] == SAMPLE_FLOWS + 1, status
            assert status["stats"]["known"] == SAMPLE_KNOWN + 1, status
            assert status["stats"]["rejected"] == 1, status
            assert status["online"] is True, status
            assert status["rates"] == [], status
            check_accounting(status, records["rows"], extra_known=(125, 240))

            # Explicitly end the detail lease and verify that records disappear.
            request_detail(state, 0)
            wait_for(state / "status.json", lambda value: value["detail_left"] == 0)
            wait_for(state / "records.json", lambda value: value["rows"] == [])
            # A second, short lease cannot resurrect rows from the first
            # window. Late counters remain associated with their generation.
            request_detail(state, 3)
            wait_for(state / "status.json", lambda value: 0 < value["detail_left"] <= 3)
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
                sender.settimeout(2)
                send_events(sender, sock_path, [private_flow[-1], *http_flow(
                    "api.github.com", cookie=701, born=701, sport=50701)])
            fresh = wait_for(state / "records.json", lambda value: bool(value["rows"]))
            assert [r["sport"] for r in fresh["rows"]] == [50701], fresh
            expired = wait_for(state / "status.json", lambda value: value["detail_left"] == 0)
            assert expired["stats"]["known"] == SAMPLE_KNOWN + 2
            assert not read_json(state / "records.json")["rows"]
            assert not (state / "detail.processing").exists()
            check_rates(state, sock_path)
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=4)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=4)
            if proc.returncode not in (0, -15):
                stderr = proc.stderr.read() if proc.stderr else ""
                raise AssertionError(f"flowloomd exited {proc.returncode}: {stderr}")
        assert not clients_path.exists()
        assert read_json(state / "status.json")["device_epoch"] == ""
        check_restart(binary, state, initial_epoch)
    print("app Linux socket integration passed")


if __name__ == "__main__":
    main()
