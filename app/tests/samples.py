#!/usr/bin/env python3
"""Synthetic event samples shared by offline and Linux socket tests."""
from __future__ import annotations

import json


def event(**fields):
    return json.dumps(fields, separators=(",", ":"))


def client_hello(host: str) -> bytes:
    """Synthetic TLS ClientHello carrying one server_name extension."""
    def vector(data, width=2):
        return len(data).to_bytes(width, "big") + data
    names = vector(b"\x00" + vector(host.encode("ascii")))
    extensions = vector(b"\x00\x00" + vector(names))
    hello = b"\x03\x03" + bytes(32) + b"\x00\x00\x02\xc0\x2f\x01\x00" + extensions
    return b"\x16\x03\x01" + vector(b"\x01" + vector(hello, 3))


def health(pid: int = 4242) -> str:
    return event(
        abi=1,
        event="health",
        dropped=0,
        packets=12,
        up_bytes=900,
        down_bytes=1800,
        table_full=0,
        limited=0,
        unsupported=0,
        truncated=0,
        fragmented=0,
        started=6,
        observer_pid=pid,
        replaced=0,
    )


def http_flow(
    host: str,
    *,
    cookie: int,
    born: int,
    client: str = "192.0.2.10",
    dst: str = "198.51.100.20",
    sport: int = 50000,
    up_bytes: int = 100,
    down_bytes: int = 200,
    conflict: bool = False,
) -> list[str]:
    request = f"GET / HTTP/1.1\r\nHost: {host}\r\n\r\n".encode()
    base = {
        "abi": 1,
        "client": client,
        "dst": dst,
        "proto": "tcp",
        "sport": sport,
        "port": 80,
        "cookie": cookie,
        "born": born,
        "offset": 0,
        "ordinal": 1,
    }
    first = dict(base, event="fragment", fragment=request.hex())
    rows = [event(**first)]
    if conflict:
        altered = bytearray(request)
        altered[-3] = ord("x")
        rows.append(event(**dict(base, event="fragment", fragment=bytes(altered).hex())))
    rows.append(
        event(
            abi=1,
            event="final",
            client=client,
            dst=dst,
            proto="tcp",
            sport=sport,
            port=80,
            cookie=cookie,
            born=born,
            up_bytes=up_bytes,
            down_bytes=down_bytes,
            issued=1,
            flags=3,
        )
    )
    rows.append(
        event(
            abi=1,
            event="meter",
            client=client,
            dst=dst,
            proto="tcp",
            sport=sport,
            port=80,
            cookie=cookie,
            born=born,
            up_bytes=up_bytes + 25,
            down_bytes=down_bytes + 40,
            issued=1,
            flags=3,
        )
    )
    return rows


def http_flow_reordered(
    host: str,
    *,
    cookie: int,
    born: int,
    sport: int = 50100,
) -> list[str]:
    """Two non-overlapping fragments delivered in reverse order."""
    request = f"GET / HTTP/1.1\r\nHost: {host}\r\n\r\n".encode()
    split = len(request) // 2
    base = {
        "abi": 1,
        "client": "192.0.2.10",
        "dst": "198.51.100.20",
        "proto": "tcp",
        "sport": sport,
        "port": 80,
        "cookie": cookie,
        "born": born,
    }
    rows = [
        event(**dict(base, event="fragment", offset=split, ordinal=2,
                     fragment=request[split:].hex())),
        event(**dict(base, event="fragment", offset=0, ordinal=1,
                     fragment=request[:split].hex())),
        event(**dict(base, event="final", up_bytes=100, down_bytes=200,
                     issued=2, flags=3)),
        event(**dict(base, event="meter", up_bytes=125, down_bytes=240,
                     issued=2, flags=3)),
    ]
    return rows


def tls_record_split_flow(
    host: str,
    *,
    cookie: int = 70,
    born: int = 70,
    sport: int = 50101,
) -> list[str]:
    """A ClientHello split across two legal TLS handshake records and TCP pieces."""
    single = client_hello(host)
    payload = single[5:]
    split = len(payload) // 2
    first = b"\x16\x03\x03" + len(payload[:split]).to_bytes(2, "big") + payload[:split]
    second = b"\x16\x03\x03" + len(payload[split:]).to_bytes(2, "big") + payload[split:]
    base = {
        "abi": 1,
        "client": "192.0.2.10",
        "dst": "198.51.100.20",
        "proto": "tcp",
        "sport": sport,
        "port": 443,
        "cookie": cookie,
        "born": born,
    }
    return [
        event(**dict(base, event="fragment", offset=0, ordinal=1,
                     fragment=first.hex())),
        event(**dict(base, event="fragment", offset=len(first), ordinal=2,
                     fragment=second.hex())),
        event(**dict(base, event="final", up_bytes=len(first) + len(second),
                     down_bytes=200, issued=2, flags=3)),
    ]


def http_flow_retransmit(
    host: str,
    *,
    cookie: int = 71,
    born: int = 71,
    sport: int = 50102,
    variant: str = "full",
) -> list[str]:
    """Multiple transport segments can cover the same prefix positions."""
    head = f"GET / HTTP/1.1\r\nHost: {host}\r\n\r\n".encode()
    request = head + b"x" * (4096 - len(head))
    base = {
        "abi": 1,
        "client": "192.0.2.10",
        "dst": "198.51.100.20",
        "proto": "tcp",
        "sport": sport,
        "port": 80,
        "cookie": cookie,
        "born": born,
    }
    parts = {
        "full": [(0, request), (0, request)],
        "overlap": [(1024, request[1024:]), (0, request[:2048])],
        "conflict": [(0, request), (0, b"X")],
        "gap": [(0, request[:128]), (129, request[129:])],
        "over_budget": [(0, request), (0, request), (0, request[:1])],
        "late_conflict": [(0, request[:2048]), (1024, request[1024:]), (4095, b"Y")],
        "fill_gap": [(0, request[:128]), (129, request[129:]), (120, request[120:135])],
    }[variant]
    rows = [event(**base, event="fragment", offset=start, ordinal=i, fragment=part.hex())
            for i, (start, part) in enumerate(parts, 1)]
    rows.append(event(**base, event="final", up_bytes=sum(len(p) for _, p in parts),
                      down_bytes=200, issued=len(parts), flags=3))
    return rows


def dns_flow(*, cookie: int = 30, born: int = 30,
             dst: str = "119.29.29.29", sport: int = 53000) -> list[str]:
    return [
        event(
            abi=1,
            event="final",
            client="192.0.2.10",
            dst=dst,
            proto="udp",
            sport=sport,
            port=53,
            cookie=cookie,
            born=born,
            up_bytes=64,
            down_bytes=128,
            issued=0,
            flags=0,
        )
    ]


SAMPLE_FLOWS = 17
SAMPLE_KNOWN = 10


def all_samples() -> list[str]:
    rows = [health()]
    rows += http_flow("api.github.com", cookie=1, born=1)
    rows += http_flow("feishu.cn", cookie=2, born=2, sport=50001)
    rows += http_flow("doubao.com", cookie=3, born=3, sport=50002)
    rows += dns_flow()
    rows += dns_flow(cookie=31, born=31, dst="223.5.5.5", sport=53001)
    rows += http_flow("unknown.example", cookie=40, born=40, sport=50003)
    # Exact host matching must not treat a subdomain as the registered host.
    rows += http_flow("subdomain.github.com", cookie=41, born=41, sport=50005)
    rows += http_flow("api.github.com", cookie=50, born=50, sport=50004, conflict=True)
    rows += http_flow_reordered("api.github.com", cookie=60, born=60)
    rows += tls_record_split_flow("api.github.com")
    rows += http_flow_retransmit("api.github.com")
    for i, variant in enumerate(("overlap", "conflict", "gap", "over_budget",
                                 "late_conflict", "fill_gap"), 1):
        rows += http_flow_retransmit("api.github.com", variant=variant,
                                    cookie=71+i, born=71+i, sport=50102+i)
    return rows


def check_reassembly(rows):
    checks = {50100: "none", 50101: "none", 50102: "none", 50103: "none",
              50104: "overlap_conflict", 50105: "truncated", 50106: "budget",
              50107: "overlap_conflict", 50108: "none"}
    for sport, reason in checks.items():
        row = next(r for r in rows if r["sport"] == sport)
        assert row["reason"] == reason and row["id"] == (1001 if reason == "none" else 0), row
        if reason != "none":
            assert row["host"] == "" and row["evidence"] == "none", row
