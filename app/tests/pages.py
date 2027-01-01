#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Synthetic detail leases, bounded paging and restore on Linux AF_UNIX."""
from contextlib import contextmanager
import json
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time

from socket_integration import RULES, read_json, request_detail, send_events, wait_for
from samples import http_flow
from memory import counters

BINARY = Path(sys.argv[1] if len(sys.argv) > 1 else "./flowloomd").resolve()


def flow(seq, **overrides):
    item = dict(abi=1, event="final", client="192.0.2.10", dst="198.51.100.20",
                proto="udp", sport=30000 + seq, port=53, cookie=seq, born=seq + 10000,
                up_bytes=seq, down_bytes=seq * 2, issued=0, flags=0)
    item.update(overrides)
    return json.dumps(item, separators=(",", ":"))


@contextmanager
def daemon(state, *options):
    status = state / "status.json"
    with subprocess.Popen([BINARY, "--state-dir", state, "--rules", RULES, *options]) as proc:
        try:
            wait_for(status, lambda s: s.get("device_epoch") and s["detail_paging"])
            endpoint = state / "records.sock"
            assert endpoint.is_socket() and endpoint.stat().st_mode & 0o777 == 0o600
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
                sender.settimeout(5)
                yield (lambda events: send_events(sender, state / "events.sock", events)), proc.pid
        finally:
            proc.terminate()
            proc.wait(timeout=5)
            assert proc.returncode == 0, proc.returncode
        assert not endpoint.exists() and not read_json(status)["detail_paging"]


def page(state, cursor="", limit=64, scope="all", ids="", clients="", query="", error=None, sizes=None):
    raw = "\n".join([cursor, str(limit), scope, ids, clients, query, ""]).encode("utf-8")
    reply = subprocess.run([BINARY, "--records-page", "--state-dir", state], input=raw,
                           check=True, stdout=subprocess.PIPE, timeout=5).stdout
    assert 0 < len(reply) <= 65536
    if sizes is not None:
        sizes.append(len(reply))
    result = json.loads(reply)
    if error:
        assert result == {"ok": False, "error": error}, result
        return
    assert result["ok"] and not result["gap"] and len(result["rows"]) <= limit, result
    assert result["epoch"] and all(isinstance(r["seq"], str) for r in result["rows"])
    return result


def check_ring(state):
    status = state / "status.json"
    with daemon(state, "--detail-rows", "1024", "--http") as (send, _):
        page(state, error="expired")
        request_detail(state, 180)
        current = wait_for(status, lambda s: s["detail_left"] > 0)
        capacity = current["detail_capacity"]
        assert capacity in (256, 512, 1024)
        epoch = current["detail_epoch"]
        empty = page(state)
        assert empty["rows"] == [] and empty["hours"] == []
        # A stalled reader cannot block ingestion or other clients.
        with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as idle:
            idle.connect(str(state / "records.sock"))
            send(flow(i) for i in range(1, capacity + 1))
            wait_for(status, lambda s: s["detail_count"] == capacity)
            first = page(state)
        assert first["epoch"] == epoch and first["capacity"] == first["total"] == capacity
        assert first["evicted"] == 0 and len(first["rows"]) == 64
        assert sum(h[2] for h in first["hours"]) == capacity
        assert first["resume"] == page(state)["resume"]
        assert first["next"] != first["resume"]
        assert "hours" not in page(state, clients="192.0.2.10")
        assert [int(r["seq"]) for r in first["rows"]] == list(range(capacity, capacity - 64, -1))
        legacy = read_json(state / "records.json")
        assert len(legacy["rows"]) == 256 and legacy["evicted"] == capacity - 256
        assert [r["sport"] for r in legacy["rows"]] == list(range(30000 + capacity, 30000 + capacity - 256, -1))
        assert not any("seq" in r or "ifindex" in r for r in legacy["rows"])
        empty = page(state, query="does-not-exist.invalid")
        assert not empty["rows"] and bool(empty["next"]) == (capacity > 512)
        for kw in (dict(cursor="???"), dict(limit=0), dict(limit=65), dict(scope="unused"),
                   dict(ids="2,0"), dict(ids="4294967296"), dict(ids=","),
                   dict(clients="2001::db8::1"), dict(clients="192.0.2.10@4"),
                   dict(query="x\nx"), dict(query="x" * 257), dict(query="hi\x00"),
                   dict(cursor=first["next"], query="different")):
            page(state, error="invalid", **kw)
        # A meter for a row outside the compatibility window updates the full ring.
        send([flow(1, event="meter", up_bytes=500, down_bytes=700)])
        expected = capacity * (capacity + 1) // 2
        wait_for(status, lambda s: int(s["stats"]["accounted_up_bytes"]) == expected + 499)
        start = page(state, "oldest")
        assert page(state)["resume"] != first["resume"]
        assert "hours" not in start
        assert start["rows"][0]["up_bytes"] == "500", start
        assert start["rows"][0]["down_bytes"] == "700", start
        assert len(page(state, scope="unknown", query="udp 53 无端点规则 未匹配端点",
                        clients="192.0.2.10")["rows"]) == 64
        hints = page(state, query="疑似 DNS PORT_HINT")["rows"]
        assert len(hints) == 64 and all(r["protocol"] == "dns" and
                                        r["protocol_confidence"] == "port_hint" for r in hints)
        assert not page(state, query="dns header")["rows"]
        seen = [int(r["seq"]) for r in start["rows"]]
        cursor = start["next"]
        end = capacity
        while cursor:
            # New arrivals continue in L0 while export reads the immutable L1
            # snapshot created by the first page.
            send(flow(i) for i in range(end + 1, end + 10))
            end += 9
            block = page(state, cursor)
            assert block["total"] == capacity
            seen.extend(int(r["seq"]) for r in block["rows"])
            cursor = block["next"]
        assert seen == list(range(1, capacity + 1)), seen
        # Parallel newest-first browsing, filters and oldest-first export
        # must not invalidate each other. The old meter remains frozen too.
        assert page(state, first["resume"])["rows"] == first["rows"]
        assert page(state, first["next"])["rows"][0]["seq"] == str(capacity - 64)
        cursor = first["next"]
        while cursor:
            old = page(state, cursor)
            cursor = old["next"]
        assert old["rows"][-1]["up_bytes"] == "1"
        wait_for(status, lambda s: s["stats"]["flows"] == end)
        second = page(state, "oldest", limit=1)
        assert second["evicted"] == end - capacity
        send([flow(end + 1), flow(end + 2),
              flow(1, event="meter", up_bytes=999999, down_bytes=999999)])
        wait_for(status, lambda s: s["stats"]["flows"] == end + 2)
        # Writes after the first page do not interrupt the pinned snapshot.
        continuation = page(state, second["next"], limit=1)
        assert continuation["rows"][0]["seq"] == str(int(second["rows"][0]["seq"]) + 1)
        # A late meter still advances aggregate bytes, never a reused row slot.
        overwritten = page(state, query=str(30000 + capacity + 1))
        by_sport = {r["sport"]: r for r in overwritten["rows"]}
        assert by_sport[30000 + capacity + 1]["up_bytes"] == str(capacity + 1)
        current = read_json(status)
        expected = (end + 2) * (end + 3) // 2 + 999998
        assert int(current["stats"]["unknown_up_bytes"]) == expected, current
        assert current["reasons"][0]["up_bytes"] == current["gaps"][0]["up_bytes"] == str(expected)
        assert sum(h[2] for h in overwritten["hours"]) == end + 2
        assert sum(int(h[5]) for h in overwritten["hours"]) == expected
        assert sum(int(h[6]) for h in overwritten["hours"]) == (end + 2) * (end + 3) + 999997
        assert all(len(h) == 7 and h[0] % 3600 == 0 and h[1] == 0 for h in overwritten["hours"])
        old = page(state, limit=2)["next"]
        request_detail(state, 0)
        page(state, error="expired")
        wait_for(status, lambda s: not s["detail_epoch"] and s["detail_count"] == 0)
        request_detail(state, 40)
        current = wait_for(status, lambda s: s["detail_left"] > 0)
        assert current["detail_epoch"] != epoch
        page(state, old, error="expired")
        assert not page(state)["hours"]
        send([flow(1, event="meter", up_bytes=1000000, down_bytes=1000000)])
        send(http_flow("api.github.com", cookie=5001, born=5001))
        wait_for(status, lambda s: s["detail_count"] == 1)
        assert len(page(state, scope="known", ids="1001,1002", query="GitHuB tcp 已识别")["rows"]) == 1
        assert not page(state, scope="unknown")["rows"]
        assert not page(state, ids="1002")["rows"]
        assert page(state)["rows"][0]["seq"] == "1"
        send([flow(5002, port=3478), flow(5003, port=3478, flags=1),
              flow(5004, dst="223.5.5.5"), flow(5005, port=3478, flags=3),
              flow(5006, port=41641, flags=4)])
        wait_for(status, lambda s: s["detail_count"] == 6)
        assert not page(state, query="疑似 STUN/TURN")["rows"]
        assert [r["sport"] for r in page(state, scope="unknown",
                query="stun_binding 请求 header")["rows"]] == [35003]
        assert [r["sport"] for r in page(state, scope="known",
                query="stun_software 软件标识 header")["rows"]] == [35005]
        assert [r["sport"] for r in page(state, scope="known",
                query="disco_magic 报文标识 tailscale_disco")["rows"]] == [35006]
        assert [r["sport"] for r in page(state, scope="known",
                query="223.5.5.5 疑似 DNS 服务端点 port_hint")["rows"]] == [35004]
        final = page(state)
        assert sum(h[1] for h in final["hours"]) == 4
        assert sum(h[2] for h in final["hours"]) == 2
        print("detail paging passed", capacity, "rows, max 64/page, simultaneous export and hourly totals")


def check_readers(state):
    """A browse and an export survive a full wrap and repeated live refreshes."""
    status = state / "status.json"
    with daemon(state, "--detail-rows", "256") as (send, _):
        request_detail(state, 120)
        wait_for(status, lambda s: s["detail_left"] > 0)
        send(flow(i) for i in range(1, 257))
        wait_for(status, lambda s: s["detail_count"] == 256)
        a = page(state, limit=1)
        assert page(state, a["next"], limit=1)["rows"][0]["seq"] == "255"
        send([flow(257)])
        wait_for(status, lambda s: s["stats"]["flows"] == 257)
        b = page(state, "oldest", limit=1)
        assert b["rows"][0]["seq"] == "2"
        send(flow(i) for i in range(258, 515))
        wait_for(status, lambda s: s["stats"]["flows"] == 514)
        c = page(state, limit=1)
        assert c["rows"][0]["seq"] == "514"
        assert page(state, a["next"], limit=1)["rows"][0]["seq"] == "255"
        assert page(state, b["next"], limit=1)["rows"][0]["seq"] == "3"
        for i in range(515, 518):
            send([flow(i)])
            wait_for(status, lambda s: s["stats"]["flows"] == i)
            assert page(state, limit=1)["rows"][0]["seq"] == str(i)
        page(state, c["next"], limit=1, error="stale")
        assert page(state, a["resume"], limit=1)["rows"][0]["seq"] == "256"
        assert page(state, b["next"], limit=1)["rows"][0]["seq"] == "3"
        assert sum(h[2] for h in page(state)["hours"]) == 517
        request_detail(state, 0)
        page(state, b["next"], error="expired")
        wait_for(status, lambda s: not s["detail_left"])
        request_detail(state, 30)
        wait_for(status, lambda s: s["detail_left"] > 0)
        assert page(state)["hours"] == []
        print("simultaneous browse, export, refresh, bounded eviction and reset passed")


def check_auto(state):
    """Fill the auto-sized ring and traverse it in both directions with long rows."""
    status = state / "status.json"
    host = ("x" * 63 + ".") * 3 + "y" * 53 + ".invalid"
    client = "2001:db8:1111:2222:3333:4444:5555:6666"
    dst = "2001:db8:aaaa:bbbb:cccc:dddd:eeee:ffff"
    value = (1 << 64) - 1
    assert len(host) == 253
    with daemon(state, "--detail-rows", "auto", "--http") as (send, pid):
        request_detail(state, 300)
        current = wait_for(status, lambda s: s["detail_left"] > 0)
        capacity = current["detail_capacity"]
        assert 256 <= capacity <= 16384 and not (capacity & (capacity - 1))
        idle = counters(pid)
        send(row for i in range(1, capacity + 1)
             for row in http_flow(host, cookie=i, born=20000 + i, client=client, dst=dst,
                                  sport=30000 + i, up_bytes=value, down_bytes=value - i)[:2])
        loaded = wait_for(status, lambda s: s["detail_count"] == capacity)
        assert loaded["stats"]["flows"] == capacity and not loaded["stats"]["rejected"]
        assert loaded["detail_epoch"] == current["detail_epoch"]
        full = counters(pid)
        sizes = []
        for cursor, first, step in [("", capacity, -1), ("oldest", 1, 1)]:
            expected = first
            while True:
                block = page(state, cursor, sizes=sizes)
                assert block["total"] == capacity and block["evicted"] == 0 and block["rows"]
                for row in block["rows"]:
                    assert row["seq"] == str(expected) and row["sport"] == 30000 + expected
                    assert row["client"] == client and row["dst"] == dst and row["host"] == host
                    assert row["up_bytes"] == str(value) and row["down_bytes"] == str(value - expected)
                    expected += step
                cursor = block["next"]
                if not cursor:
                    break
            assert expected == first + step * capacity
        after = counters(pid)
        print("auto paging passed", json.dumps(dict(
            capacity=capacity, pages=len(sizes), max_bytes=max(sizes), total_bytes=sum(sizes),
            idle_rss_kib=idle["Rss"], full_rss_kib=full["Rss"], after_rss_kib=after["Rss"],
            daemon_hwm_kib=after["VmHWM"]), sort_keys=True))


def check_interfaces(state):
    status = state / "status.json"
    with daemon(state, "--interface", "lan,iot") as (send, _):
        request_detail(state, 30)
        wait_for(status, lambda s: s["detail_left"] > 0)
        send([flow(1, ifindex=4), flow(1, ifindex=5), flow(2),
              flow(3, ifindex=4, client="fe80::1", dst="2001:db8::2"),
              flow(3, ifindex=5, client="fe80::1", dst="2001:db8::2")])
        current = wait_for(status, lambda s: s["detail_count"] == 4)
        assert current["stats"]["rejected"] == 1
        assert [d["ifindex"] for d in current["devices"]] == [4, 5, 4, 5]
        mapping = (state / "clients.tsv").read_text().splitlines()
        assert mapping[0].endswith("\tlan,iot")
        assert [line.split("\t")[2] for line in mapping[1:]] == ["4", "5", "4", "5"]
        assert len(page(state, clients="192.0.2.10@4,fe80:0::1@4")["rows"]) == 2
        assert [r["ifindex"] for r in page(state, clients="fe80::1@5")["rows"]] == [5]
        for invalid in ("192.0.2.10", "192.0.2.10@0", "fe80::1@5@4", "192.0.2.10@"):
            page(state, clients=invalid, error="invalid")
        print("multi-LAN scoped client filtering passed")


def check_restore(state):
    state.mkdir(mode=0o700)
    path = state / "detail.restore"
    status = state / "status.json"
    saved = int(time.time()) - 50
    header = f"FLOWLOOM-RESTORE 1 {saved} 180 13 2\n"
    line = "192.0.2.10\t198.51.100.20\tudp\t{}\t53\t3\t4\t12345\t0\t\tno_endpoint_rule\tudp_53\tnone\t\n"
    data = header + line.format(30002) + line.format(30001)
    path.write_text(data)
    path.chmod(0o600)
    with daemon(state, "--detail-rows", "auto"):
        current = read_json(status)
        assert 0 < current["detail_left"] <= 130 and current["detail_count"] == 2
        assert current["stats"]["flows"] == 0 and not path.exists()
        assert [r["sport"] for r in page(state)["rows"]] == [30002, 30001]
        assert page(state)["hours"] == []
        assert len(page(state, query="疑似 DNS port_hint")["rows"]) == 2
        assert current["protocols"] == []
        assert page(state)["evicted"] == 13
        assert [r["sport"] for r in page(state, "oldest")["rows"]] == [30001, 30002]
    for bad, mode, iface in [(data, 0o644, "lan"), (data, 0o600, "lan,iot"),
                             (data[:-3], 0o600, "lan"),
                             (data.replace(f"{saved} 180", f"{saved} 10"), 0o600, "lan")]:
        path.write_text(bad)
        path.chmod(mode)
        with daemon(state, "--interface", iface):
            current = read_json(status)
            assert not current["detail_left"] and not current["detail_count"] and not path.exists()
            page(state, error="expired")
    print("detail restore passed for expiry, private permissions, truncation and ambiguous interface")


def main():
    info = json.loads(subprocess.check_output([BINARY, "--l0-info"]))
    assert 256 <= info["recommended"] <= info["max"] <= 16384 and info["max_interfaces"] == 4
    assert info["browse_views"] == 3 and info["hour_bytes"] == 168 * 7 * 8
    with tempfile.TemporaryDirectory(prefix="fl-page-") as tmp:
        check_ring(Path(tmp) / "ring")
        check_readers(Path(tmp) / "readers")
        check_auto(Path(tmp) / "auto")
        check_interfaces(Path(tmp) / "ifaces")
        check_restore(Path(tmp) / "restore")


if __name__ == "__main__":
    main()
