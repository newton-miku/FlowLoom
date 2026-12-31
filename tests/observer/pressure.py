#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Overfill a tiny flow map and verify that traffic and tracking can recover."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import socket
import tempfile
import time

from netns import CLIENT, checked, network, ready, start_daemon, start_observer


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
    pages = []
    for info in (root / "fdinfo").iterdir():
        for line in info.read_text().splitlines():
            if line.startswith("memlock:"):
                pages.append(int(line.split()[1]))
    if pages:
        result["fdinfo_memlock_bytes"] = sum(pages)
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
        # At least three batches are required to publish this first group.
        burst(as_client, 10000, 160)
        initial = checked(status, lambda s: s["stats"]["known"] >= 160, daemon, observer)
        assert initial["stats"]["known"] == initial["stats"]["flows"] == 160, initial
        assert initial["stats"]["dropped"] == initial["stats"]["orphaned"] == 0, initial

        burst(as_client, 10200, 1200)
        full = checked(status, lambda s: s["health"]["table_full"] > 0 and
                       s["health"]["started"] + s["health"]["table_full"] == 1360 and
                       s["stats"]["known"] == s["health"]["started"], daemon, observer)
        assert full["health"]["started"] >= 1024, full
        assert full["stats"]["orphaned"] == full["stats"]["rejected"] == 0, full
        assert full["stats"]["flows"] == full["stats"]["known"], full
        assert int(full["stats"]["packets"]) == 2720, full
        # Under pressure, UDP idle entries age out after three seconds.
        # Allow another tick plus margin before probing with fresh tuples.
        time.sleep(5)
        burst(as_client, 12000, 3)
        after = checked(status, lambda s: s["stats"]["known"] >= full["stats"]["known"] + 3,
                        daemon, observer)
        assert after["health"]["table_full"] == full["health"]["table_full"], after
        assert after["stats"]["orphaned"] == after["stats"]["rejected"] == 0, after
        assert after["stats"]["known"] == after["health"]["started"], after
        assert int(after["stats"]["packets"]) == 2726, after
        print(json.dumps({"profile": "tiny", "udp_round_trips": 1363,
                          "identified": after["stats"]["known"],
                          "table_full": after["health"]["table_full"],
                          "tracked_after_recovery": 3, "observer": memory(observer),
                          "daemon": memory(daemon)}, sort_keys=True))


if __name__ == "__main__":
    main()
