#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Linux-only, synthetic tests for the opt-in HTTP metadata ring."""
import json
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time

from pages import BINARY, daemon, page
from samples import health, http_flow, http_flow_reordered, tls_record_split_flow
from socket_integration import read_json, request_detail, wait_for


def call(state, action, error=None):
    raw = subprocess.check_output([BINARY, "--http-diag", action, "--state-dir", state],
                                  stdin=subprocess.DEVNULL, timeout=5)
    assert 0 < len(raw) <= 65536
    result = json.loads(raw)
    if error:
        assert result == {"ok": False, "error": error}, result
    elif action == "read":
        assert set(result) == {"ok", "epoch", "left", "capacity", "rows"}
        assert result["ok"] and 0 < result["left"] <= 300
        assert re.fullmatch(r"[0-9]+-[0-9]+", result["epoch"])
        assert len(result["rows"]) <= result["capacity"] == 64
    else:
        assert result == {"ok": True}, result
    return result


def inactive(available):
    return dict(available=available, left=0, epoch="", count=0, capacity=64)


def request(seq, target="/", method="GET", host="demo.example", extra="", tail="", **kwargs):
    data = f"{method} {target} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n{tail}".encode()
    rows = http_flow(host, cookie=seq, born=time.monotonic_ns(), sport=40000 + seq, **kwargs)
    rows[0] = json.dumps(dict(json.loads(rows[0]), fragment=data.hex()), separators=(",", ":"))
    return rows


def check_disabled(state, *options):
    status = state / "status.json"
    with daemon(state, *options) as (send, _):
        send([health()])
        s = wait_for(status, lambda x: x["online"])
        assert s["http_diag"] == inactive(False)
        call(state, "start", error="unavailable")
        call(state, "stop")
        call(state, "read", error="expired")


def check_control(state):
    status = state / "status.json"
    with daemon(state, "--http") as (send, pid):
        assert read_json(status)["http_diag"] == inactive(False)
        call(state, "start", error="unavailable")
        send([health(), *request(1)])
        s = wait_for(status, lambda x: x["online"] and x["stats"]["flows"] == 1)
        assert s["http_diag"] == inactive(True) and not s["detail_left"]
        call(state, "read", error="expired")
        call(state, "reset", error="invalid")
        # The ordinary page CLI cannot send any diagnostic command.
        for wire in [b"\0S", b"\0R", b"\0X", b"HTTP-DIAG\nstart\n\0"]:
            reply = subprocess.check_output([BINARY, "--records-page", "--state-dir", state],
                                            input=wire, timeout=5)
            assert json.loads(reply) == dict(ok=False, error="invalid")
        with socket.socket(socket.AF_UNIX, socket.SOCK_SEQPACKET) as peer:
            peer.settimeout(5)
            peer.connect(str(state / "records.sock"))
            peer.sendall(b"\0S" + b"x" * 11000)
            assert not json.loads(peer.recv(65536))["ok"]
        call(state, "read", error="expired")
        before = request(2)
        send(before[:1])
        call(state, "start")
        current = read_json(status)["http_diag"]
        assert current["available"] and current["left"] == 300 and current["count"] == 0
        assert current["epoch"].endswith(f"-{pid}")
        call(state, "start", error="active")
        assert call(state, "read")["epoch"] == current["epoch"]
        send([health(), *before[1:], *http_flow("future.example", cookie=3, born=2**63)])
        wait_for(status, lambda x: x["stats"]["flows"] == 3)
        assert not call(state, "read")["rows"]
        pending = request(4)
        send([*pending[:1], *request(5)])
        wait_for(status, lambda x: x["http_diag"]["count"] == 1)
        assert call(state, "read")["rows"][0]["sport"] == 40005
        call(state, "stop")
        assert read_json(status)["http_diag"] == inactive(True)
        call(state, "stop")
        call(state, "read", error="expired")
        send([health()])
        call(state, "start")
        assert call(state, "read")["epoch"] != current["epoch"]
        send([*pending[1:], *request(6)])
        wait_for(status, lambda x: x["stats"]["flows"] == 6)
        assert [r["sport"] for r in call(state, "read")["rows"]] == [40006]
        send([health(pid=13000)])
        wait_for(status, lambda x: x["online"] and x["http_diag"] == inactive(True))
        call(state, "read", error="expired")
        call(state, "start")
        send(request(7))
        wait_for(status, lambda x: x["http_diag"]["count"] == 1)
        s = wait_for(status, lambda x: not x["online"], timeout=10)
        assert s["http_diag"] == inactive(False)
        call(state, "read", error="expired")
        send([health(pid=13000)])
        wait_for(status, lambda x: x["online"])
        call(state, "read", error="expired")
        call(state, "start")
        send(request(8))
        wait_for(status, lambda x: x["http_diag"]["count"] == 1)
    assert read_json(status)["http_diag"] == inactive(False)
    print("HTTP diagnostics control, observed flow birth, heartbeat and stop passed")


def check_fields(state):
    status = state / "status.json"
    with daemon(state, "--http") as (send, _):
        send([health()])
        wait_for(status, lambda x: x["online"])
        call(state, "start")
        valid = request(1, "/secretPath/asset.Js?key=secretQuery/trick.zip", "POST", "API.GITHUB.COM:80",
                        "Cookie: secretCookie\r\nAuthorization: Bearer secretAuth\r\n",
                        "secretBody\r\nGET /secretExtra HTTP/1.1\r\nHost: second.example\r\n\r\n")
        send([*valid, valid[-1], valid[-2], *request(2, "/my/secretPath.secretSuffix"),
              *request(3, "/a////b.M3U8#secretFragment/next.js", "HEAD"),
              *request(4, "/.json", "PUT"), *request(5, "/d.css/", "OPTIONS"),
              *request(6, "/" + "d/" * 1500 + "file.WOFF2", "DELETE"),
              *request(7, "/secretPath.mp4", "PATCH"), *request(8, "/?secretQuery=/x.css", "TRACE"),
              *http_flow_reordered("ordered.example", cookie=9, born=time.monotonic_ns()),
              *request(10, method="SECRETMETHOD"), *request(11, method="CONNECT"),
              *request(12, extra="Host: duplicate.example\r\n"), *request(13, extra="bad field\r\n"),
              *request(14, target="http://secretAuthority.example/"),
              *tls_record_split_flow("https.example", cookie=15, born=time.monotonic_ns()),
              *http_flow("conflict.example", cookie=16, born=time.monotonic_ns(), conflict=True)])
        current = wait_for(status, lambda x: x["stats"]["flows"] == 16)
        assert current["http_diag"]["count"] == 9 and not current["detail_count"], current
        result = call(state, "read")
        rows = result["rows"][::-1]
        assert len(rows) == 9 and "secret" not in json.dumps(result).lower()
        assert "second.example" not in json.dumps(result)
        assert set(rows[0]) == {"last", "client", "dst", "sport", "port", "host", "method",
                                "depth", "ext", "id", "name"}
        assert rows[0]["id"] and rows[0]["name"] and rows[0]["host"] == "api.github.com"
        assert not rows[1]["id"] and not rows[1]["name"] and rows[1]["host"] == "demo.example"
        assert all(r["port"] == 80 and 0 < r["last"] <= time.time() for r in rows)
        assert [(r["method"], r["depth"], r["ext"]) for r in rows] == [
            ("POST", 2, "js"), ("GET", 2, ""), ("HEAD", 2, "m3u8"), ("PUT", 1, ""),
            ("OPTIONS", 1, ""), ("DELETE", 32, "woff2"), ("PATCH", 1, "mp4"),
            ("TRACE", 0, ""), ("GET", 0, "")]
        page(state, error="expired")
        for file in state.iterdir():
            if file.is_file():
                data = file.read_bytes().lower()
                assert all(key not in data for key in (b"secret", b"demo.example", b'"method"', b'"ext"'))
        send([health()])
        request_detail(state, 60)
        wait_for(status, lambda x: x["detail_left"] > 0)
        send(request(17, "/secretPath/demo.zip"))
        wait_for(status, lambda x: x["detail_count"] == 1 and x["http_diag"]["count"] == 10)
        detail = page(state)["rows"][0]
        assert not (set(detail) & {"depth", "ext", "method"}) and detail["sport"] == 40017
        call(state, "stop")
        assert page(state)["rows"] == [detail]
        call(state, "read", error="expired")
        send([health()])
        call(state, "start")
        send(request(18))
        wait_for(status, lambda x: x["http_diag"]["count"] == 1)
        request_detail(state, 0)
        wait_for(status, lambda x: not x["detail_left"])
        assert [r["sport"] for r in call(state, "read")["rows"]] == [40018]
    print("HTTP diagnostics method, suffix, privacy and independent detail leases passed")


def check_ring(state):
    status = state / "status.json"
    host = ".".join(["a" * 63] * 3 + ["b" * 61])
    with daemon(state, "--http", "--interface", "lan,iot") as (send, _):
        send([health()])
        wait_for(status, lambda x: x["online"])
        call(state, "start")
        send(json.dumps(dict(json.loads(line), ifindex=i % 2 + 10))
             for i in range(1, 70)
             for line in request(i, host=host, client="2001:db8::1", dst="2001:db8::2"))
        current = wait_for(status, lambda x: x["stats"]["flows"] == 69)
        assert current["http_diag"]["count"] == 64
        rows = call(state, "read")["rows"]
        assert [r["sport"] for r in rows] == list(range(40069, 40005, -1))
        assert all(r["ifindex"] == r["sport"] % 2 + 10 and r["host"] == host and
                   r["client"] == "2001:db8::1" and r["dst"] == "2001:db8::2" for r in rows)
    print("HTTP diagnostics 64-row wrap, long host, IPv6 and multiple interfaces passed")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="fl-http-") as temp:
        root = Path(temp)
        check_disabled(root / "off")
        check_disabled(root / "count", "--mode", "count", "--http")
        check_disabled(root / "rules", "--http", "--rules", root / "absent.flr")
        check_control(root / "control")
        check_fields(root / "fields")
        check_ring(root / "ring")
