#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Exercise real TCX ingress + egress in two anonymous, isolated network namespaces."""
from __future__ import annotations

from contextlib import contextmanager, ExitStack
import binascii
import json
import os
from pathlib import Path
import select
import shutil
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "app/tests"))
from samples import client_hello

OBSERVER = ROOT / "observer/flowloom-observer"
OBJECT = ROOT / "observer/observe.bpf.o"
DAEMON = ROOT / "app/flowloomd"
RULES = ROOT / "engine/build/services.flr"
SERVER = "192.0.2.1"
CLIENT = "192.0.2.2"
SERVER6 = "2001:db8::1"
CLIENT6 = "2001:db8::2"
DNS = {"119.29.29.29": 2001, "223.5.5.5": 2002}
REQUEST = b"GET / HTTP/1.1\r\nHost: api.github.com\r\n\r\n"
RESPONSE = b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK"
CLONE_NEWNET = 0x40000000


def netns(fd=None):
    """Enter an existing namespace or isolate this single-threaded process."""
    if hasattr(os, "setns") and hasattr(os, "unshare"):
        if fd is None:
            os.unshare(CLONE_NEWNET)
        else:
            os.setns(fd, CLONE_NEWNET)
        return
    # Python < 3.12 lacks these os wrappers.
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    rc = libc.unshare(CLONE_NEWNET) if fd is None else libc.setns(fd, CLONE_NEWNET)
    if rc != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code))


def ip(*args):
    subprocess.run(["ip", *args], check=True, timeout=5)


def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
            raise
    if proc.returncode != 0:
        raise RuntimeError(f"{proc.args[0]} exited with {proc.returncode}")


@contextmanager
def network(*, dual_stack=False, routed=False):
    # Nothing below runs in the host network namespace. Keep namespace handles
    # in /proc only, with no named namespaces, mounts or host-side veth.
    netns()
    with ExitStack() as stack:
        server = stack.enter_context(open("/proc/self/ns/net", "rb", buffering=0))
        ip("link", "add", "lan", "type", "veth", "peer", "name", "peer")
        # Hold a second anonymous namespace just long enough to move the peer.
        with subprocess.Popen([sys.executable, "-B", __file__, "--hold-netns"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
            try:
                if not select.select([child.stdout], [], [], 10)[0] or child.stdout.read(1) != b"1":
                    raise RuntimeError("client network namespace unavailable")
                client = stack.enter_context(open(f"/proc/{child.pid}/ns/net", "rb", buffering=0))
                ip("link", "set", "peer", "netns", str(child.pid))
            finally:
                child.stdin.close()
                try:
                    child.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    child.kill()
                    raise
        if child.returncode:
            raise RuntimeError("client namespace helper failed")

        @contextmanager
        def as_client():
            netns(client.fileno())
            try:
                yield
            finally:
                netns(server.fileno())

        ip("link", "set", "lo", "up")
        ip("addr", "add", f"{SERVER}/24", "dev", "lan")
        if dual_stack:
            ip("-6", "addr", "add", f"{SERVER6}/64", "dev", "lan", "nodad")
        ip("link", "set", "lan", "up")
        if not routed:
            for addr in DNS:
                ip("addr", "add", f"{addr}/32", "dev", "lo")
        with as_client():
            ip("link", "set", "lo", "up")
            ip("addr", "add", f"{CLIENT}/24", "dev", "peer")
            if dual_stack:
                ip("-6", "addr", "add", f"{CLIENT6}/64", "dev", "peer", "nodad")
            ip("link", "set", "peer", "up")
            # The public service addresses terminate on the isolated server.
            # Neither namespace has a default route or any external interface.
            for addr in DNS:
                ip("route", "add", f"{addr}/32", "via", SERVER)
            if routed:
                ip("route", "add", "198.51.100.0/24", "via", SERVER)
        yield as_client


@contextmanager
def second_lan():
    """A third anonymous namespace on the other side of the isolated router."""
    ip("link", "add", "iot", "type", "veth", "peer", "name", "right")
    with ExitStack() as stack:
        router = stack.enter_context(open("/proc/self/ns/net", "rb", buffering=0))
        with subprocess.Popen([sys.executable, "-B", __file__, "--hold-netns"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
            try:
                if not select.select([child.stdout], [], [], 10)[0] or child.stdout.read(1) != b"1":
                    raise RuntimeError("second LAN namespace unavailable")
                second = stack.enter_context(open(f"/proc/{child.pid}/ns/net", "rb", buffering=0))
                ip("link", "set", "right", "netns", str(child.pid))
            finally:
                child.stdin.close()
                child.wait(timeout=5)

        @contextmanager
        def as_second():
            netns(second.fileno())
            try:
                yield
            finally:
                netns(router.fileno())

        Path("/proc/sys/net/ipv4/ip_forward").write_text("1\n")
        ip("addr", "add", "198.51.100.1/24", "dev", "iot")
        ip("link", "set", "iot", "up")
        for addr in DNS:
            ip("route", "add", addr + "/32", "via", "198.51.100.2")
        with as_second():
            ip("link", "set", "lo", "up")
            ip("addr", "add", "198.51.100.2/24", "dev", "right")
            ip("link", "set", "right", "up")
            ip("route", "add", "192.0.2.0/24", "via", "198.51.100.1")
            for addr in DNS:
                ip("addr", "add", addr + "/32", "dev", "lo")
        yield as_second


def checked(path, predicate, *processes, timeout=10):
    deadline = time.monotonic() + timeout
    last = None
    while time.monotonic() < deadline:
        for proc in processes:
            if proc.poll() is not None:
                raise RuntimeError(f"{proc.args[0]} exited with {proc.returncode}")
        if path.is_file():
            last = json.loads(path.read_text(encoding="utf-8"))
            if predicate(last):
                return last
        time.sleep(0.05)
    raise AssertionError(f"timed out waiting for {path.name}: {last}")


def start_daemon(stack, state):
    proc = subprocess.Popen([DAEMON, "--interface", "lan", "--state-dir", state,
                             "--rules", RULES, "--profile", "tiny", "--http", "--learning"])
    stack.callback(stop, proc)
    checked(state / "status.json", lambda s: (state / "events.sock").is_socket() and
            s["rules"]["count"] > 0, proc)
    return proc


def start_observer(stack, address, mode="observe"):
    proc = subprocess.Popen([OBSERVER, "--object", OBJECT, "--interface", "lan",
                             "--socket", address, "--profile", "tiny", "--mode", mode, "--http"])
    stack.callback(stop, proc)
    return proc


def ready(state, daemon, observer):
    status = state / "status.json"
    checked(status, lambda s: s["online"] and s["health"]["observer_pid"] == observer.pid,
            daemon, observer)
    temporary = state / "request.tmp"
    temporary.write_text("90\n", encoding="ascii")
    temporary.chmod(0o600)
    temporary.replace(state / "detail.request")
    checked(status, lambda s: s["detail_left"] > 0, daemon, observer)


def exchange(sender, receiver, payload):
    sender.sendall(payload)
    # A timeout-mode socket may short-read even with MSG_WAITALL.
    received = bytearray()
    while len(received) < len(payload):
        part = receiver.recv(len(payload) - len(received))
        assert part, "unexpected EOF"
        received.extend(part)
    assert received == payload


@contextmanager
def tcp(as_client, port, payload, address=SERVER):
    family = socket.AF_INET6 if address == SERVER6 else socket.AF_INET
    with ExitStack() as stack:
        listener = stack.enter_context(socket.socket(family))
        listener.settimeout(5)
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind((address, port))
        listener.listen()
        with as_client():
            client = stack.enter_context(socket.socket(family))
            client.settimeout(5)
            client.connect((address, port))
        server = stack.enter_context(listener.accept()[0])
        listener.close()  # Other concurrent test flows reuse this listening port.
        server.settimeout(5)
        if payload is not None:
            exchange(client, server, payload)
            exchange(server, client, RESPONSE if port == 80 else b"ok")
        yield client, server


def udp(as_client, addr):
    query = bytes.fromhex("123401000001000000000000") + b"\x07example\x04test\x00\x00\x01\x00\x01"
    reply = query[:2] + b"\x81\x83" + query[4:]
    with socket.socket(type=socket.SOCK_DGRAM) as server:
        server.settimeout(5)
        server.bind((addr, 53))
        with as_client(), socket.socket(type=socket.SOCK_DGRAM) as client:
            client.settimeout(5)
            client.sendto(query, (addr, 53))
            data, source = server.recvfrom(512)
            assert data == query and source[0] == CLIENT
            server.sendto(reply, source)
            assert client.recvfrom(512) == (reply, (addr, 53))


def verify_observation(state, as_client):
    status, records = state / "status.json", state / "records.json"
    with ExitStack() as stack:
        daemon = start_daemon(stack, state)
        observer = start_observer(stack, state / "events.sock")
        ready(state, daemon, observer)
        with tcp(as_client, 80, REQUEST) as (client, server):
            with tcp(as_client, 443, client_hello("api.github.com")) as (tls_client, tls_server):
                # This payload acknowledges the server response. Advancing
                # ACKs must not invalidate an earlier complete ClientHello.
                exchange(tls_client, tls_server, b"after response")
            with tcp(as_client, 80, REQUEST, SERVER6):
                pass
            for addr in DNS:
                udp(as_client, addr)
            first = checked(status, lambda s: s["stats"]["flows"] >= 5, daemon, observer)
            assert first["stats"]["known"] == first["stats"]["flows"] == 5, first
            assert first["stats"]["orphaned"] == first["stats"]["dropped"] == 0, first
            assert int(first["stats"]["packets"]) >= 10, first
            assert first["health"]["started"] == 5, first
            rows = checked(records, lambda r: len(r["rows"]) >= 5, daemon, observer)["rows"]
            assert len(rows) == 5, rows
            for row in rows:
                assert row["client"] == (CLIENT6 if row["dst"] == SERVER6 else CLIENT), row
                assert int(row["up_bytes"]) > 0 and int(row["down_bytes"]) > 0, row
                if row["dst"] in DNS:
                    assert row["id"] == DNS[row["dst"]] and row["port"] == 53, row
                    assert row["proto"] == "udp" and not row["host"], row
                else:
                    assert row["dst"] in {SERVER, SERVER6} and row["id"] == 1001, row
                    assert row["host"] == "api.github.com", row
                    assert row["evidence"] == {80: "http_host", 443: "tls_sni"}[row["port"]], row
            assert {r["dst"] for r in rows} == {SERVER, SERVER6, *DNS}, rows
            assert {r["port"] for r in rows} == {53, 80, 443}, rows
            old = next(row for row in rows if row["port"] == 80 and row["dst"] == SERVER)
            # The classification window has closed. Additional payload must
            # advance this row's two byte counters without creating a new flow.
            exchange(client, server, REQUEST)
            exchange(server, client, RESPONSE)
            checked(records, lambda r: any(
                x["port"] == 80 and x["dst"] == SERVER and x["sport"] == old["sport"]
                and int(x["up_bytes"]) >= int(old["up_bytes"]) + len(REQUEST)
                and int(x["down_bytes"]) >= int(old["down_bytes"]) + len(RESPONSE)
                for x in r["rows"]), daemon, observer)
            more = checked(status, lambda s: int(s["stats"]["packets"]) >
                           int(first["stats"]["packets"]), daemon, observer)
            assert more["stats"]["flows"] == more["stats"]["known"] == 5, more
            assert more["stats"]["orphaned"] == more["stats"]["dropped"] == 0, more
            assert sum(s["flows"] for s in more["services"]) == 5, more

        # New event consumer on the same socket path. Existing endpoint flows
        # must be finalized again before any subsequent meter messages.
        stop(daemon)
        daemon = start_daemon(stack, state)
        ready(state, daemon, observer)
        restarted = checked(status, lambda s: s["stats"]["known"] >= 2, daemon, observer)
        assert restarted["stats"]["orphaned"] == 0, restarted
        assert {s["id"] for s in restarted["services"]} >= set(DNS.values()), restarted
        stop(observer)
        observer = start_observer(stack, state / "events.sock")
        ready(state, daemon, observer)
        with tcp(as_client, 80, REQUEST):
            pass
        checked(records, lambda r: any(x["id"] == 1001 and x["port"] == 80
                                      for x in r["rows"]), daemon, observer)
        print("TCX observation passed: IPv4, IPv6, HTTP, TLS, two UDP DNS endpoints, meters and restarts")


def verify_timing(state, as_client):
    """Use the same destination for fast, delayed and silent connections."""
    with ExitStack() as stack:
        daemon = start_daemon(stack, state)
        observer = start_observer(stack, state / "events.sock")
        ready(state, daemon, observer)
        hello = client_hello("raw.githubusercontent.com")
        fast = stack.enter_context(tcp(as_client, 443, client_hello("api.github.com")))
        delayed = stack.enter_context(tcp(as_client, 443, None))
        late = stack.enter_context(tcp(as_client, 443, None))
        silent = stack.enter_context(tcp(as_client, 443, None))
        time.sleep(1.4)
        exchange(*delayed, hello[:15])
        time.sleep(0.15)
        exchange(*delayed, hello[15:])
        exchange(*delayed[::-1], b"ok")
        time.sleep(1.9)
        exchange(*late, hello)
        exchange(*late[::-1], b"ok")
        records = state / "records.json"
        rows = checked(records, lambda r: len(r["rows"]) >= 4, daemon, observer)["rows"]
        by_port = {row["sport"]: row for row in rows}
        assert len(by_port) == len(rows) == 4, rows
        quick, slow, expired, idle = [by_port[c.getsockname()[1]]
                                      for c, _ in (fast, delayed, late, silent)]
        status = checked(state / "status.json", lambda s: s["stats"]["flows"] >= 4,
                         daemon, observer)
        print("TCX timing (immediate, +1.4s split, +3.45s, silent):",
              [(r["id"], r["host"], r["reason"], r.get("gap")) for r in
               (quick, slow, expired, idle)], status["gaps"], flush=True)
        assert quick["id"] == 1001 and quick["host"] == "api.github.com", quick
        assert slow["id"] == 1001 and slow["host"] == "raw.githubusercontent.com", slow
        for row in (expired, idle):
            assert not row["id"] and not row["host"] and row["reason"] == "no_evidence", row
            assert row["gap"] == "no_client_data", row
        assert len(status["gaps"]) == 1 and status["gaps"][0]["reason"] == "no_client_data", status
        assert status["gaps"][0]["flows"] == 2, status
        for direction in ("up_bytes", "down_bytes"):
            assert status["gaps"][0][direction] == status["stats"]["unknown_" + direction], status
        assert status["stats"]["flows"] == 4 and status["stats"]["known"] == 2, status
        assert status["stats"]["rejected"] == status["stats"]["dropped"] == 0, status
        # Once finalized, even a valid handshake must only advance byte totals.
        exchange(*silent, hello)
        checked(records, lambda r: len(r["rows"]) == 4 and any(
            x["sport"] == idle["sport"] and x["gap"] == "no_client_data" and not x["id"]
            and int(x["up_bytes"]) >= int(idle["up_bytes"]) + len(hello)
            for x in r["rows"]), daemon, observer)
        final = json.loads((state / "status.json").read_bytes())
        assert final["stats"]["flows"] == 4 and final["stats"]["rejected"] == 0, final


def verify_dns(state, as_client):
    """Test silent expiry and reuse on one socket without external DNS."""
    with ExitStack() as stack:
        daemon = start_daemon(stack, state)
        observer = start_observer(stack, state / "events.sock")
        ready(state, daemon, observer)
        target = (SERVER, 53)
        server = stack.enter_context(socket.socket(type=socket.SOCK_DGRAM))
        server.settimeout(3)
        server.bind(target)
        with as_client():
            client = stack.enter_context(socket.socket(type=socket.SOCK_DGRAM))
            client.settimeout(3)
            client.bind((CLIENT, 0))
        peer = client.getsockname()
        query = bytes.fromhex("123401000001000000000000") + b"\x07private\x04test\x00\x00\x01\x00\x01"
        reply = query[:2] + b"\x81\x83" + query[4:]

        def send(data, down=False):
            a, b, dst, src = (server, client, peer, target) if down else (client, server, target, peer)
            a.sendto(data, dst)
            assert b.recvfrom(512) == (data, src)

        def snapshot(**expected):
            return checked(state / "status.json", lambda s: all(
                s["dns"][k] == v for k, v in expected.items()), daemon, observer, timeout=12)

        send(reply, True)  # no request
        send(query[:8])    # short
        send(reply)        # QR does not match direction
        send(query)
        snapshot(timeout=1, unmatched=1, malformed=1, filtered=1)
        send(reply, True)  # late response moves the same timeout to the kernel total
        send(query)
        send(reply, True)
        send(query)        # reuse after success within the same window
        send(reply, True)
        observed = snapshot(requests=3, responses=4, matched=1, unmatched=3, ambiguous=1)
        # Wait beyond the next timeout scan. No stale pending state or double count.
        final = checked(state / "status.json", lambda s: s["uptime"] >= observed["uptime"] + 4,
                        daemon, observer)
        assert final["dns"] == dict(enabled=True, window_ms=3000, requests=3, responses=4,
                                    matched=1, timeout=1, ambiguous=1, filtered=1,
                                    malformed=1, unmatched=3), final
        assert final["stats"]["known"] == 0 and final["stats"]["flows"] == 1, final
        assert final["stats"]["rejected"] == final["stats"]["dropped"] == 0, final
        assert not (state / "learn.txt").read_bytes()
        rows = json.loads((state / "records.json").read_bytes())["rows"]
        assert len(rows) == 1 and not rows[0]["host"] and not rows[0]["id"], rows
        print("TCX DNS passed: silent timeout, late reply, duplicate ID, no name or inference")


BINDING = bytes.fromhex("000100002112a442") + b"test-id-1234"
ALLOCATE = bytes.fromhex("00030008") + BINDING[4:] + bytes.fromhex("0019000411000000")
SOFTWARE = bytes.fromhex("00010014") + BINDING[4:] + bytes.fromhex("80220008") + b"tailnode"
TAILNODE = SOFTWARE + bytes.fromhex("80280004") + (binascii.crc32(SOFTWARE) ^ 0x5354554E).to_bytes(4, "big")
DISCO = bytes.fromhex("5453f09f92ac") + bytes(74)


def udp_probe(as_client, sport, payload, port=3478, later=BINDING):
    with socket.socket(type=socket.SOCK_DGRAM) as server:
        server.settimeout(3)
        server.bind((SERVER, port))
        with as_client(), socket.socket(type=socket.SOCK_DGRAM) as client:
            client.settimeout(3)
            client.bind((CLIENT, sport))
            for message in (payload, later):
                client.sendto(message, (SERVER, port))
                assert server.recvfrom(512) == (message, (CLIENT, sport))
            server.sendto(ALLOCATE, (CLIENT, sport))
            assert client.recvfrom(512) == (ALLOCATE, (SERVER, port))


def verify_stun(state, as_client):
    # Only the first uplink datagram can provide request evidence. Neither
    # the later Binding nor a reverse Allocate may change the verdict.
    cases = [(BINDING, 3478, "stun_binding"), (ALLOCATE, 3478, "turn_control"),
             (BINDING[:-1], 3478, "udp_other"), (BINDING, 3479, "udp_other"),
             (BINDING + bytes(4), 3478, "udp_other"),
             (b"\x01\x01" + BINDING[2:], 3478, "udp_other"),
             (BINDING[:4] + bytes(16), 3478, "udp_other")]
    with ExitStack() as stack:
        daemon = start_daemon(stack, state)
        observer = start_observer(stack, state / "events.sock")
        ready(state, daemon, observer)
        for i, (data, port, _) in enumerate(cases):
            udp_probe(as_client, 25000 + i, data, port)
        current = checked(state / "status.json", lambda s: s["stats"]["flows"] >= len(cases),
                          daemon, observer)
        assert current["stats"]["unknown"] == current["stats"]["flows"] == len(cases), current
        assert not current["stats"]["rejected"] and not current["stats"]["dropped"]
        records = checked(state / "records.json", lambda r: len(r["rows"]) == len(cases), daemon, observer)
        rows = sorted(records["rows"], key=lambda r: r["sport"])
        for i, ((data, port, gap), row) in enumerate(zip(cases, rows)):
            assert row["sport"] == 25000 + i and row["port"] == port and row["gap"] == gap, row
            assert row["reason"] == "no_endpoint_rule" and row["evidence"] == "none", row
            assert int(row["up_bytes"]) == 84 + len(data) + len(BINDING), row
            assert int(row["down_bytes"]) == 42 + len(ALLOCATE), row
            assert not row["host"] and not row["id"], row
        assert not (state / "learn.txt").read_bytes()
        print("TCX UDP/3478 passed: Binding, Allocate, negative cases and no application learning")


def verify_tailscale(state, as_client):
    # A later positive packet must never upgrade the initial verdict.
    cases = [
        (TAILNODE, 3478, "stun_software", "stun_binding"),
        (TAILNODE.replace(b"tailnode", b"tailNode"), 3478, "none", "stun_binding"),
        (TAILNODE[:23] + bytes([9]) + TAILNODE[24:], 3478, "none", "stun_binding"),
        (TAILNODE[:35] + bytes([5]) + TAILNODE[36:], 3478, "none", "stun_binding"),
        (TAILNODE[:-1], 3478, "none", ""),
        (TAILNODE, 3479, "none", ""),
        (b"\x00\x09" + TAILNODE[2:], 3478, "none", "turn_control"),
        (DISCO, 41641, "disco_magic", "tailscale_disco"),
        (DISCO[:-1], 41641, "none", "udp_41641"),
        (b"X" + DISCO[1:], 41641, "none", "udp_41641"),
        (bytes.fromhex("01000000") + bytes(144), 41641, "none", "udp_41641"),
        (DISCO, 41642, "none", ""),
        (DISCO, 50001, "disco_magic", "tailscale_disco"),
    ]
    with ExitStack() as stack:
        daemon = start_daemon(stack, state)
        observer = start_observer(stack, state / "events.sock")
        ready(state, daemon, observer)
        for i, (data, port, _, _) in enumerate(cases):
            udp_probe(as_client, 41641 if port == 50001 else 26000 + i,
                      data, port, TAILNODE if port == 3478 else DISCO)
        status = checked(state / "status.json", lambda s: s["stats"]["flows"] >= len(cases),
                         daemon, observer)
        assert status["stats"]["known"] == 3 and status["stats"]["flows"] == len(cases), status
        assert not status["stats"]["rejected"] and not status["stats"]["dropped"], status
        rows = checked(state / "records.json", lambda r: len(r["rows"]) == len(cases), daemon, observer)
        for (_, _, evidence, protocol), row in zip(cases, sorted(rows["rows"], key=lambda r: r["sport"])):
            assert row["id"] == (0 if evidence == "none" else 1005), row
            assert row["evidence"] == evidence and row["protocol"] == protocol and not row["host"], row
        assert not (state / "learn.txt").read_bytes()
        print("TCX Tailscale passed: tailnode, disco, port guards, unknown controls and no learning")


def verify_count(path, as_client):
    # Inspect the wire directly. A count-only daemon ignoring fragments would
    # not prove that payload never left the kernel in this mode.
    with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as receiver, ExitStack() as stack:
        receiver.bind(str(path))
        receiver.settimeout(6)
        observer = start_observer(stack, path, mode="count")
        health = json.loads(receiver.recv(16384))
        assert health["event"] == "health" and health["observer_pid"] == observer.pid, health
        with tcp(as_client, 80, REQUEST):
            pass
        with tcp(as_client, 443, client_hello("api.github.com")):
            pass
        udp(as_client, next(iter(DNS)))
        udp_probe(as_client, 25010, TAILNODE)
        udp_probe(as_client, 25011, DISCO, 41641)
        ports = set()
        deadline = time.monotonic() + 8
        while len(ports) < 5 and time.monotonic() < deadline:
            event = json.loads(receiver.recv(16384))
            assert event["event"] in {"health", "final", "meter"}, event["event"]
            assert not any(k.startswith("dns_") for k in event), event
            if event["event"] != "health":
                assert event["issued"] == 0 and "fragment" not in event, event
                if event["port"] in (3478, 41641):
                    assert event["flags"] == 0, event
                assert event["up_bytes"] > 0 and event["down_bytes"] > 0, event
                if event["event"] == "final":
                    assert event["port"] not in ports, event
                    ports.add(event["port"])
        assert ports == {53, 80, 443, 3478, 41641}, ports
        print("TCX count mode passed: no fragments, including with --http")


def verify_routed(state):
    """Two LAN hooks see each routed packet. Each one must count exactly once."""
    with network(routed=True) as as_client, second_lan() as as_second, ExitStack() as stack:
        lan = socket.if_nametoindex("lan")
        iot = socket.if_nametoindex("iot")
        daemon = subprocess.Popen([DAEMON, "--interface", "lan,iot", "--state-dir", state,
                                   "--rules", RULES, "--profile", "tiny", "--http"])
        stack.callback(stop, daemon)
        observer = subprocess.Popen([OBSERVER, "--object", OBJECT, "--interface", "lan,iot",
                                     "--socket", state / "events.sock", "--profile", "tiny", "--http"])
        stack.callback(stop, observer)
        ready(state, daemon, observer)
        status, records = state / "status.json", state / "records.json"
        for addr in DNS:
            with as_second():
                udp(as_client, addr)
        first = checked(status, lambda s: s["stats"]["flows"] >= 2, daemon, observer)
        rows = json.loads(records.read_bytes())["rows"]
        assert first["stats"]["known"] == first["stats"]["flows"] == 2, (first, rows)
        assert first["stats"]["packets"] == "4", first
        assert first["dns"] == dict(enabled=True, window_ms=3000, requests=2, responses=2,
                                    matched=2, timeout=0, ambiguous=0, filtered=0,
                                    malformed=0, unmatched=0), first
        assert first["health"]["started"] == 2, first
        assert len(rows) == 2 and {r["dst"] for r in rows} == set(DNS), rows
        for r in rows:
            assert r["id"] == DNS[r["dst"]] and r["ifindex"] == lan and r["client"] == CLIENT, r
            assert int(r["up_bytes"]) == int(r["down_bytes"]) == 14 + 20 + 8 + 30, r
        assert first["stats"]["up_bytes"] == first["stats"]["down_bytes"] == "144", first
        # A fresh client on the other LAN, then an HTTP request forwarded
        # back across both hooks. Only the original client sends a sample.
        with tcp(as_second, 80, REQUEST, "198.51.100.1"):
            pass
        with as_client(), tcp(as_second, 443, client_hello("api.github.com"), CLIENT):
            pass
        final = checked(status, lambda s: s["stats"]["flows"] >= 4, daemon, observer)
        rows = json.loads(records.read_bytes())["rows"]
        assert final["stats"]["known"] == final["stats"]["flows"] == 4, (final, rows)
        assert final["stats"]["rejected"] == final["stats"]["dropped"] == 0, final
        assert {r["ifindex"] for r in final["devices"]} == {lan, iot}, final
        assert len(rows) == 4, rows
        for r in rows:
            if r["proto"] == "tcp":
                assert r["ifindex"] == iot and r["client"] == "198.51.100.2", r
                assert r["host"] == "api.github.com" and r["id"] == 1001, r
                assert int(r["up_bytes"]) > 0 and int(r["down_bytes"]) > 0, r
        print("TCX two routed LANs passed: exact UDP packet/byte totals, TCP/HTTP/TLS, both directions")


def main():
    if not __debug__:
        raise SystemExit("assertions must be enabled")
    if sys.platform != "linux" or os.geteuid() or not shutil.which("ip"):
        raise SystemExit("requires Linux, root, iproute2 and TCX support")
    for path in (OBSERVER, OBJECT, DAEMON, RULES):
        if not path.is_file():
            raise SystemExit(f"missing build input: {path}")
    with tempfile.TemporaryDirectory(prefix="fl-multi-") as td:
        verify_routed(Path(td) / "multi")
        if sys.argv[1:] == ["--multi"]:
            return
    with network(dual_stack=True) as as_client, tempfile.TemporaryDirectory(prefix="fl-tcx-") as td:
        verify_timing(Path(td) / "timing", as_client)
        if sys.argv[1:] == ["--timing"]:
            return
        verify_dns(Path(td) / "dns", as_client)
        verify_stun(Path(td) / "stun", as_client)
        verify_tailscale(Path(td) / "tailscale", as_client)
        verify_observation(Path(td) / "state", as_client)
        verify_count(Path(td) / "count.sock", as_client)


if __name__ == "__main__":
    if sys.argv[1:] == ["--hold-netns"]:
        netns()
        sys.stdout.buffer.write(b"1")
        sys.stdout.buffer.flush()
        sys.stdin.buffer.read(1)
    else:
        main()
