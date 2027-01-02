#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Synthetic Linux owner-socket checks. The default suite needs no raw socket."""
import json
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time

from http_diag import call as summary, request
from pages import BINARY, daemon, page
from samples import health, http_flow, tls_record_split_flow
from socket_integration import read_json, wait_for

CLIENT = "192.0.2.10"
START = ("start", "http", CLIENT, "0")


def cli(state, *args, error=None, data=b""):
    raw = subprocess.check_output([BINARY, "--trace-diag", *map(str, args), "--state-dir", state],
                                  input=data, timeout=5)
    assert 0 < len(raw) <= 65536
    result = json.loads(raw)
    if error:
        assert result == {"ok": False, "error": error}, result
    elif args[0] == "read":
        assert set(result) == {"ok", "epoch", "left", "mode", "client", "port", "capacity",
                               "count", "http_capacity", "udp_capacity", "http_evicted",
                               "udp_evicted", "udp_dequeued", "udp_rejected", "udp_limited",
                               "udp_dropped", "rows", "next"}, result.keys()
        assert result["ok"] and 0 < result["left"] <= 60
        assert re.fullmatch(r"[0-9]+-[0-9]+", result["epoch"])
        assert result["capacity"] == result["http_capacity"] + result["udp_capacity"]
        assert len(result["rows"]) <= 16 and result["count"] <= result["capacity"]
        assert result["http_capacity"] in (0, 32, 64, 128)
        assert result["udp_capacity"] in (0, 32, 64, 128)
        for row in result["rows"]:
            assert set(row) == {"seq", "last", "client", "dst", "sport", "port", "proto",
                                "protocol", "host", "summary", "detail", "redacted", "truncated"}
            assert row["client"] == result["client"] and 0 < row["last"] <= time.time()
            assert len(row["detail"]) <= 599 and len(row["summary"]) <= 95
            assert all(c == "\n" or " " <= c <= "~" for c in row["detail"])
        seq = [r["seq"] for r in result["rows"]]
        assert seq == sorted(set(seq), reverse=True)
        if result["next"]:
            assert len(seq) == 16 and result["next"] == seq[-1]
        if len(args) > 1:
            assert result["epoch"] == args[1] and all(i < int(args[2]) for i in seq)
    else:
        assert result == {"ok": True}, result
    return result


def expect_idle(status, available, http):
    assert status["trace_diag"] == dict(available=available, http_available=http,
                                        left=0, epoch="", count=0, capacity=0)


def disabled(state, *options):
    status = state / "status.json"
    with daemon(state, *options) as (send, _):
        send([health()])
        s = wait_for(status, lambda x: x["online"])
        expect_idle(s, not options, False)
        cli(state, *START, error="unavailable")
        cli(state, "stop")
        cli(state, "read", error="expired")
    print("Trace capability gating passed", options)


def control(state):
    status = state / "status.json"
    with daemon(state, "--http", "--interface", "fl-no-device") as (send, pid):
        expect_idle(read_json(status), False, False)
        cli(state, *START, error="unavailable")
        send([health()])
        expect_idle(wait_for(status, lambda x: x["online"]), True, True)
        cli(state, "start", "both", CLIENT, 0, error="udp_unavailable")
        cli(state, "read", error="expired")
        for ip in ("", "0.0.0.0", "0.2.3.4", "224.0.0.1", "255.255.255.255", "::",
                   "ff02::1", "10.0.0.1/24", "192.0.2.10\n123", "bad", "192.00.2.10"):
            cli(state, "start", "http", ip, 0, error="invalid")
        for port in (-1, "01", 80, 443, 1194, 4433, 4500, 5349, 8443, 8853,
                     41641, 51820, 65536, 2**64):
            cli(state, "start", "udp", CLIENT, port, error="invalid")
        for args in [("start", "HTTP", CLIENT, 0), ("start", "http", CLIENT, 53),
                     ("start", "http"), ("stop", 1), ("read", "bad", 2),
                     ("read", "1-2", 0), ("read", "2-4"), ("reset",)]:
            cli(state, *args, error="invalid")
        for raw in [b"", b"http\n192.0.2.10\n0", b"http\n192.0.2.10\n0\nx\n",
                    b"http\n192.0.2.10\x00other\n0\n", b"http\n" + b"1"*200 + b"\n0\n"]:
            cli(state, "start", data=raw, error="invalid")
        for wire in [b"\0TShttp\n192.0.2.10\n0\n", b"\0TX", b"\0TR"]:
            raw = subprocess.check_output([BINARY, "--records-page", "--state-dir", state],
                                          input=wire, timeout=5)
            assert json.loads(raw) == dict(ok=False, error="invalid")
        for wire in [b"\0TS" + b"x"*12000, b"\0TR0-0\n1\0\n", b"\0TShttp\n\n0\n", b"\0TXextra\n"]:
            with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as sock:
                sock.settimeout(5)
                sock.connect(str(state / "records.sock"))
                sock.sendall(wire)
                assert not json.loads(sock.recv(65536))["ok"]
        before = request(1)
        send(before[:1])
        summary(state, "start")
        cli(state, "start", data=b"http\n192.0.2.10\n0\n")
        active = read_json(status)["trace_diag"]
        epoch = active["epoch"]
        assert active["left"] == 60 and epoch.endswith(f"-{pid}") and not active["count"]
        assert set(active) == {"available", "http_available", "left", "count", "capacity", "epoch"}
        cli(state, *START, error="active")
        cli(state, "read", "1-2", 1, error="stale")
        cli(state, "read", epoch, 1, error="invalid")
        send([health(), *before[1:], *request(2, client="192.0.2.11"),
              *http_flow("future.example", cookie=3, born=2**63),
              *request(4), *tls_record_split_flow("tls.example", cookie=5, born=time.monotonic_ns())])
        wait_for(status, lambda x: x["stats"]["flows"] == 5)
        assert [r["sport"] for r in cli(state, "read")["rows"]] == [40004]
        assert [r["sport"] for r in summary(state, "read")["rows"]] == [40004, 40002]
        page(state, error="expired")
        cli(state, "stop")
        cli(state, "stop")
        cli(state, "read", error="expired")
        assert len(summary(state, "read")["rows"]) == 2
        cli(state, *START)
        cli(state, "read", epoch, 1, error="stale")
        summary(state, "stop")
        assert not cli(state, "read")["rows"]
        send([health(pid=13000)])
        wait_for(status, lambda x: x["online"] and not x["trace_diag"]["left"])
        cli(state, "read", error="expired")
        cli(state, *START)
        send(request(6))
        wait_for(status, lambda x: x["trace_diag"]["count"] == 1)
        expect_idle(wait_for(status, lambda x: not x["online"], timeout=10), False, False)
        cli(state, "read", error="expired")
        send([health(pid=13000)])
        wait_for(status, lambda x: x["online"])
        cli(state, *START)
    expect_idle(read_json(status), False, False)
    print("Trace lease isolation, stdin, wire validation, PID, heartbeat and stop passed")


def post(n, body, kind="application/json", more="", length=None, extra="", **kwargs):
    if length is None:
        length = len(body.encode())
    headers = f"Content-Type: {kind}\r\nContent-Length: {length}\r\n{more}"
    return request(n, method="POST", extra=headers, tail=body + extra, **kwargs)


def fragmented(events):
    row, final = map(json.loads, events[:2])
    data = bytes.fromhex(row["fragment"])
    cut = data.index(b"\r\n\r\n") + 4
    parts = [(cut + 2, data[cut+2:]), (0, data[:cut]), (cut, data[cut:cut+2]), (0, data[:cut])]
    out = [dict(row, fragment=data.hex(), ordinal=i, offset=at)
           for i, (at, data) in enumerate(parts, 1)]
    out.append(dict(final, issued=len(parts)))
    return [json.dumps(item, separators=(",", ":")) for item in out]


def fields(state):
    status = state / "status.json"
    with daemon(state, "--http") as (send, _):
        send([health()])
        wait_for(status, lambda x: x["online"])
        cli(state, *START)
        body = '{"page":2,"limit":20,"arch":"arm64","password":"LEAK"}'
        extra = "Cookie: LEAK\r\nAuthorization: Bearer LEAK\r\nX-LEAK: LEAK\r\n" \
                "User-Agent: curl/LEAK\r\nAccept: application/json\r\nConnection: keep-alive\r\n"
        mixed = r'{"items":[{"page":9,"note":"中文\"LEAK\ud800\udc00"},{"v":1}],' \
                r'"to\u006ben":{"page":777,"leak":false},"limit":45,"foo":false,"price":-3.4e-2}'
        events = [
            fragmented(post(1, body, kind="application/json; charset=UTF-8", more=extra,
                            host="Demo.Example:80",
                            target="/api/v1/packages/search?page=2&limit=20&arch=arm64&token=LEAK",
                            extra="GET /LEAK HTTP/1.1\r\nHost: second.example\r\n\r\n")),
            post(2, mixed),
            post(3, "page=1&page=2&arch=arm64&%74oken=LEAK&limit=&password=LEAK",
                 "application/x-www-form-urlencoded"),
            post(4, body, length=len(body)+10), post(5, body, length=513),
            post(6, body, more="Content-Length: 9\r\n"),
            post(7, body, more="Transfer-Encoding: chunked\r\n"),
            post(8, body, more="Content-Encoding: gzip\r\n"),
            post(9, body, kind="text/plain"), post(10, '{"page":12,"bad":"LEAK"'),
            request(11, "/LEAK/file.zip?flag&page=2&&arch=arm64&"),
            request(12, "/?%2574oken=LEAK&bad=LEAK;page=98&na%=&page=%32&arch=%2561rm64"),
            request(13, "/?" + "&".join(f"page={i}" for i in range(1, 18))),
            post(14, '{"items":[1,2,3,4,5],"page":31}'),
            request(15, "/"+("x/"*100)+"LEAK?token=LEAK"),
            post(16, '{"page":21,"bad":"\\uD800"}'),
            request(17, extra="Host: duplicate.example\r\n"),
            request(18, method="CONNECT"),
            http_flow("conflict.example", cookie=19, born=time.monotonic_ns(), conflict=True),
        ]
        send([health(), *(event for req in events for event in req)])
        current = wait_for(status, lambda x: x["stats"]["flows"] == len(events))
        assert current["trace_diag"]["count"] == 16, current["trace_diag"]
        result = cli(state, "read")
        raw = json.dumps(result).lower()
        assert all(word not in raw for word in ("leak", "second.example", "page=777", "page=98")), raw
        rows = {r["sport"]-40000: r for r in result["rows"]}
        details = {i: r["detail"] for i, r in rows.items()}
        assert rows[1]["summary"] == "POST /api/v1/packages/search", rows[1]
        assert rows[1]["host"] == "demo.example" and not rows[1]["truncated"]
        assert all(r["proto"] == "tcp" and r["protocol"] == "HTTP" for r in rows.values())
        assert "page=2&limit=20&arch=arm64&token=[hidden] HTTP/1.1\nHost: demo.example" in details[1]
        assert "page=2, limit=20, arch=arm64, password=[hidden]" in details[1]
        assert "User-Agent: curl\nAccept: application/json\nConnection: keep-alive" in details[1]
        assert "items=[{page=9, note=[hidden](string)}, {v=1}]" in details[2], details[2]
        assert "token=[hidden], limit=45, foo=[hidden](bool), price=[hidden](number)" in details[2]
        assert "page=1&page=2&arch=arm64&token=[hidden]&limit=[empty]" in details[3]
        for i, why in enumerate(["incomplete sample", "over 512 bytes", "ambiguous headers",
                                 "encoded", "encoded", "unsupported type", "invalid"], 4):
            assert why in details[i] and "page=" not in details[i], details[i]
        assert rows[4]["truncated"] and rows[5]["truncated"]
        assert "/[hidden]/[hidden].zip?flag=[present]&page=2&[omitted]&arch=arm64&[omitted]" in details[11]
        assert "page=2&arch=[hidden]" in details[12] and "arm64" not in details[12]
        assert "page=16&[omitted]" in details[13] and rows[13]["truncated"]
        assert "[...]], page=31" in details[14] and rows[14]["truncated"]
        assert rows[15]["truncated"] and "[truncated]" in details[15]
        assert "invalid" in details[16] and "page=21" not in details[16]
        for file in state.iterdir():
            if file.is_file():
                raw = file.read_bytes().lower()
                assert all(word not in raw for word in (b"leak", b"demo.example", b"page=", b"arch="))
    print("Trace split headers/body, retransmission, JSON, forms, omission and privacy passed")


def paging(state):
    status = state / "status.json"
    host = ".".join(["a"*63]*3 + ["b"*61])
    with daemon(state, "--http", "--interface", "lan,iot") as (send, _):
        send([health()])
        wait_for(status, lambda x: x["online"])
        cli(state, "start", "http", "2001:db8::1", 0)
        cap = cli(state, "read")["http_capacity"]

        def batch(start, end):
            send([health()])
            send(json.dumps(dict(json.loads(line), ifindex=i % 2 + 10), separators=(",", ":"))
                 for i in range(start, end+1)
                 for line in request(i, "/api/"+"images/"*70, host=host,
                                     client="2001:db8::1", dst="2001:db8::2"))
            wait_for(status, lambda x: x["stats"]["flows"] == end)

        batch(1, cap+2)
        data = cli(state, "read")
        epoch, cursor = data["epoch"], data["next"]
        assert data["count"] == cap and data["http_evicted"] == 2 and not data["udp_capacity"]
        rows = data["rows"]
        batch(cap+3, cap+5)
        while data["next"]:
            data = cli(state, "read", epoch, data["next"])
            rows += data["rows"]
        assert [r["seq"] for r in rows] == list(range(cap+2, 5, -1))
        assert all(r["sport"] == 40000+r["seq"] and r["host"] == host for r in rows)
        batch(cap+6, 2*cap+6)
        last = cli(state, "read", epoch, cursor)
        assert not last["rows"] and not last["next"] and last["http_evicted"] == cap+6
    print("Trace IPv6, independent HTTP capacity and stable cursor under overwrite passed", cap)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="fl-trace-") as temp:
        root = Path(temp)
        disabled(root / "http-off")
        disabled(root / "count", "--mode", "count", "--http")
        disabled(root / "missing", "--http", "--rules", root / "absent.flr")
        fields(root / "fields")
        control(root / "control")
        paging(root / "paging")
