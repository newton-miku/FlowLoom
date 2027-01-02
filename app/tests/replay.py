#!/usr/bin/env python3
"""Offline app ABI replay. No sockets, root privileges or network access."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
from samples import all_samples, check_reassembly, client_hello, health, http_flow, SAMPLE_FLOWS, SAMPLE_KNOWN

ROOT = Path(__file__).resolve().parents[1]
RULES = ROOT.parent / "engine" / "build" / "services.flr"


def check_accounting(status, rows, extra_known=(0, 0)):
    """The small fixtures include every finalized row except extra_known."""
    stats = status["stats"]
    for direction, extra in zip(("up", "down"), extra_known):
        field = direction + "_bytes"
        total = sum(int(row[field]) for row in rows) + extra
        unknown = sum(int(row[field]) for row in rows if not row["id"])
        assert stats["accounted_" + field] == str(total), status
        assert stats["unknown_" + field] == str(unknown), status
        assert sum(int(s[field]) for s in status["services"]) + unknown == total, status
        assert sum(int(s[field]) for s in status["reasons"]) == unknown, status


def check_cumulative(binary, state):
    # Repeated finals and meter updates are cumulative. Both counters of a
    # regressing event must be rejected, even if one of them has advanced.
    first = http_flow("unknown.example", cookie=11, born=12)
    meter = json.loads(first[-1])
    known = http_flow("api.github.com", cookie=13, born=14)
    events = [health(), *first, first[-1], json.dumps(dict(meter, event="final")),
              json.dumps(dict(meter, up_bytes=124, down_bytes=999)),
              json.dumps(dict(meter, up_bytes=400, down_bytes=300)), *known, health()]

    def run(lines, mode):
        subprocess.run([str(binary), "--input", "-", "--state-dir", str(state),
                        "--rules", str(RULES), "--http", "--mode", mode],
                       input="\n".join(lines) + "\n", text=True, check=True)
        result = json.loads((state / "status.json").read_bytes())
        assert result["online"] is False and result["rates"] == [], result
        assert json.loads((state / "records.json").read_bytes())["rows"] == []
        for direction in ("up_bytes", "down_bytes"):
            # All aggregate counters use saturating unsigned 64-bit addition.
            amount = min((1 << 64) - 1, sum(int(row[direction]) for row in result["reasons"]))
            assert str(amount) == result["stats"]["unknown_" + direction], result
        if mode == "count":
            assert result["gaps"] == [], result
            assert result["protocols"] == [], result
            assert [r["reason"] for r in result["reasons"]] == ["count_only"], result
        return result["stats"]

    for mode in ("observe", "count"):
        stats = run(events, mode)
        assert stats["rejected"] == 1 and stats["flows"] == 2, stats
        assert (stats["up_bytes"], stats["down_bytes"]) == ("900", "1800"), stats
        assert (stats["accounted_up_bytes"], stats["accounted_down_bytes"]) == ("525", "540"), stats
        expected = ("400", "300") if mode == "observe" else ("525", "540")
        assert (stats["unknown_up_bytes"], stats["unknown_down_bytes"]) == expected, stats
    # No health stream. A second tuple saturates the aggregate rather than
    # wrapping it, and visible counters fall back to the finalized totals.
    limit = (1 << 64) - 1
    huge = dict(meter, event="final", issued=0, up_bytes=limit - 1, down_bytes=limit)
    stats = run([json.dumps(huge), json.dumps(dict(huge, cookie=22))], "count")
    for prefix in ("", "accounted_", "unknown_"):
        assert stats[prefix + "up_bytes"] == stats[prefix + "down_bytes"] == str(limit), stats
    # Two different unknown reasons can separately be below the limit while
    # their sum saturates. No bucket is allowed to wrap or turn negative.
    stats = run([json.dumps(huge), json.dumps(dict(huge, cookie=23, flags=16))], "observe")
    assert stats["unknown_up_bytes"] == stats["unknown_down_bytes"] == str(limit), stats


def check_eviction(binary, state):
    # Force collisions by varying only the CPU portion of the generation.
    # Every final starts at its own counters. A later meter for an evicted
    # generation cannot enter a newer bucket, even on the same five-tuple.
    packet = dict(abi=1, client="192.0.2.10", dst="198.51.100.20", proto="udp",
                  sport=53000, port=443, born=1000, issued=0)
    lines = [health()]
    expected = {"no_endpoint_rule": [0, 0, 0], "budget": [0, 0, 0]}
    for cookie in range(1, 97):
        flags = 16 if cookie % 3 == 0 else 0
        item = dict(packet, cookie=cookie, flags=flags)
        first = json.dumps(dict(item, event="final", up_bytes=1, down_bytes=7))
        update = json.dumps(dict(item, event="meter", up_bytes=cookie, down_bytes=9 * cookie))
        lines.extend([first, first, update, update])
        totals = expected["budget" if flags else "no_endpoint_rule"]
        totals[0] += 1
        totals[1] += cookie
        totals[2] += 9 * cookie
    lines.append(health(pid=4343))
    # At most 32 of 96 generations are resident. Replay every final meter at
    # its last value. Resident meters are idempotent, stale ones are orphans.
    for cookie in range(1, 97):
        lines.append(json.dumps(dict(packet, cookie=cookie, flags=16 if cookie % 3 == 0 else 0,
                                     event="meter", up_bytes=cookie, down_bytes=9 * cookie)))
    subprocess.run([str(binary), "--input", "-", "--state-dir", str(state),
                    "--rules", str(RULES), "--profile", "tiny"],
                   input="\n".join(lines) + "\n", text=True, check=True)
    result = json.loads((state / "status.json").read_bytes())
    stats = result["stats"]
    assert stats["evicted"] == stats["orphaned"] == 64 and stats["rejected"] == 0, result
    assert stats["flows"] == stats["unknown"] == 96, result
    assert {row["reason"]: [row["flows"], int(row["up_bytes"]), int(row["down_bytes"])]
            for row in result["reasons"]} == expected, result
    count, up, down = expected["no_endpoint_rule"]
    assert result["gaps"] == [dict(reason="udp_443", flows=count,
                                    up_bytes=str(up), down_bytes=str(down))], result
    assert result["protocols"] == [dict(id="quic", label="疑似 QUIC", confidence="port_hint",
                                        flows=96, up_bytes=str(sum(range(1, 97))),
                                        down_bytes=str(9 * sum(range(1, 97))))], result
    for i, field in enumerate(("up_bytes", "down_bytes"), 1):
        total = str(sum(r[i] for r in expected.values()))
        assert stats["unknown_" + field] == stats["accounted_" + field] == total, stats
    assert json.loads((state / "records.json").read_bytes())["rows"] == []
    assert packet["client"] not in json.dumps(result) and packet["dst"] not in json.dumps(result)


def check_dns(binary, state):
    base = json.loads(health())
    counters = dict(window_ms=3000, requests=9, responses=8, matched=5,
                    timeout=2, ambiguous=2, filtered=1, malformed=3, unmatched=3)
    live = dict(base, **{"dns_" + k: v for k, v in counters.items()})
    disabled = dict(enabled=False, **dict.fromkeys(counters, 0))

    def replay(mode, *events):
        subprocess.run([str(binary), "--input", "-", "--state-dir", str(state),
                        "--rules", str(RULES), "--mode", mode],
                       input="".join(json.dumps(e) + "\n" for e in events), text=True, check=True)
        result = json.loads((state / "status.json").read_bytes())
        assert result["services"] == [] and result["stats"]["flows"] == 0, result
        assert not any(k.startswith("dns_") for k in result["health"]), result
        return result

    # Legacy health omits all DNS fields. Partial snapshots must never replace
    # complete snapshots. Repeated health events are absolute, not deltas.
    partial = [{k: v for k, v in live.items() if k != "dns_" + m} for m in counters]
    result = replay("observe", base, live, live, *partial, dict(live, dns_window_ms=1))
    assert result["dns"] == dict(enabled=True, **counters), result
    assert result["stats"]["rejected"] == len(counters) + 1, result
    assert replay("observe", live, base)["dns"] == disabled
    assert replay("count", live)["dns"] == disabled


def check_protocols(binary, state):
    listed_cases = [
        # flags 1 and 2 mean request evidence only for UDP to port 3478.
        ("udp", 3478, 1, b"", "stun_binding"),
        ("udp", 3478, 2, b"", "turn_control"),
        ("udp", 3478, 0, b"", "udp_other"),
        ("udp", 3478, 5, b"", "udp_other"),
        ("udp", 3479, 1, b"", "udp_other"),
        ("tcp", 3478, 2, b"", "tcp_other"),
        # A midstream DNS connection can close before finalization. Only
        # MIDSTREAM (32), optionally with CLOSED (4), is eligible here.
        ("tcp", 53, 32, b"", "endpoint"),
        ("tcp", 53, 36, b"", "endpoint"),
        ("tcp", 53, 40, b"", "truncated"),
        ("tcp", 53, 48, b"", "budget"),
        ("tcp", 53, 160, b"", "budget"),
        ("tcp", 53, 100, b"", "midstream"),
        ("tcp", 53, 36, b"x", "midstream"),
        ("tcp", 443, 36, b"", "midstream"),
        ("tcp", 853, 32, b"", "endpoint"),
        ("tcp", 853, 36, b"", "endpoint"),
        ("tcp", 853, 40, b"", "truncated"),
        ("tcp", 853, 48, b"", "budget"),
        ("tcp", 853, 160, b"", "budget"),
        ("tcp", 853, 37, b"", "midstream"),
        ("tcp", 853, 100, b"", "midstream"),
        ("tcp", 853, 36, b"x", "midstream"),
        ("tcp", 853, 96, b"", "midstream"),
        ("tcp", 853, 65, b"", "seq_unverified"),
        ("tcp", 853, 32, b"x", "midstream"),
        ("tcp", 853, 3, client_hello("unlisted.example"), "no_rule"),
        ("tcp", 853, 3, client_hello("dns.alidns.com")[:-1], "truncated"),
        ("tcp", 853, 3, b"invalid", "malformed"),
        ("tcp", 853, 3, client_hello("name.test")[:52] + b"\xfe\x0d" +
         client_hello("name.test")[54:], "ech_outer_only"),
    ]
    # A matching transport and port alone cannot identify the provider.
    unlisted_cases = [
        ("tcp", 53, 32, b"", "midstream"),
        ("tcp", 53, 36, b"", "midstream"),
        ("tcp", 853, 32, b"", "midstream"),
        ("tcp", 853, 36, b"", "midstream"),
    ]
    cases = listed_cases + unlisted_cases
    events = []
    for i, (proto, port, flags, payload, want) in enumerate(cases, 1):
        listed = i <= len(listed_cases)
        key = dict(abi=1, client="192.0.2.10", dst="223.5.5.5" if listed else "192.0.2.1",
                   proto=proto, sport=53001, port=port, cookie=i, born=3000 + i)
        if payload:
            events.append(dict(key, event="fragment", fragment=payload.hex(), offset=0, ordinal=1))
        final = dict(key, event="final", up_bytes=10, down_bytes=30, issued=int(bool(payload)), flags=flags)
        events.extend([final, dict(final, event="meter", up_bytes=50, down_bytes=60)])
    for mode in ("observe", "count"):
        subprocess.run([str(binary), "--input", "-", "--state-dir", str(state), "--rules", str(RULES),
                        "--mode", mode, "--detail-seconds", "60"],
                       input="".join(json.dumps(e) + "\n" for e in events), text=True, check=True)
        status = json.loads((state / "status.json").read_bytes())
        rows = json.loads((state / "records.json").read_bytes())["rows"]
        assert len(rows) == status["stats"]["flows"] == len(cases) and not status["stats"]["rejected"]
        check_accounting(status, rows)
        for case, row in zip(cases, reversed(rows)):
            expected = case[-1] if mode == "observe" else "count_only"
            assert row["id"] == (2002 if expected == "endpoint" else 0), row
            assert (row["gap"] or (row["evidence"] if row["id"] else row["reason"])) == expected, row
            protocol = expected if expected in ("stun_binding", "turn_control") else (
                "dot" if mode == "observe" and case[:2] == ("tcp", 853) else "")
            confidence = "port_hint" if protocol == "dot" else "header" if protocol else ""
            assert (row["protocol"], row["protocol_confidence"]) == (protocol, confidence), row
        for kind in ("stun_binding", "turn_control"):
            gaps = [g for g in status["gaps"] if g["reason"] == kind]
            assert gaps == ([dict(reason=kind, flows=1, up_bytes="50", down_bytes="60")]
                            if mode == "observe" else []), gaps


def check_protocol_totals(binary, state):
    """One independent hint per flow. Headers and exact multicast tuples take priority."""
    remote = "198.51.100.20"
    cases = [
        # dst, transport, destination port, flags, hint, service
        ("223.5.5.5", "udp", 53, 0, "dns", 2002),
        ("119.29.29.29", "udp", 53, 0, "dns", 2001),
        (remote, "udp", 53, 0, "dns", 0),
        (remote, "udp", 443, 0, "quic", 0),
        (remote, "udp", 41641, 0, "udp_41641", 0),
        (remote, "tcp", 853, 0, "dot", 0),
        (remote, "udp", 3478, 1, "stun_binding", 0),
        (remote, "udp", 3478, 2, "turn_control", 0),
        (remote, "udp", 3479, 3, "", 0),
        (remote, "udp", 3478, 17, "", 0),
        (remote, "udp", 3478, 0, "", 0),
        ("239.255.255.250", "udp", 1900, 0, "ssdp", 0),
        ("ff02::c", "udp", 1900, 0, "ssdp", 0),
        ("ff05::c", "udp", 1900, 0, "ssdp", 0),
        ("ff02::1:c", "udp", 1900, 0, "", 0),
        ("239.255.255.249", "udp", 1900, 0, "", 0),
        ("239.255.255.250", "tcp", 1900, 0, "", 0),
        ("239.255.255.250", "udp", 1901, 0, "", 0),
        ("ff12::8384", "udp", 21027, 0, "syncthing_discovery", 0),
        ("255.255.255.255", "udp", 21027, 0, "syncthing_discovery", 0),
        ("192.0.2.255", "udp", 21027, 0, "", 0),
        ("ff12:1::8384", "udp", 21027, 0, "", 0),
        ("ff12::8384", "udp", 21028, 0, "", 0),
        (remote, "tcp", 41641, 0, "", 0),
        (remote, "udp", 853, 0, "", 0),
    ]
    events, expected = [], {}
    for i, (dst, proto, port, flags, hint, _) in enumerate(cases, 1):
        final = dict(abi=1, event="final", client="2001:db8::10" if ":" in dst else "192.0.2.10",
                     dst=dst, proto=proto, sport=50000 + i, port=port, cookie=i, born=5000 + i,
                     up_bytes=i, down_bytes=2 * i, issued=0, flags=flags)
        update = dict(final, event="meter", up_bytes=3 * i, down_bytes=7 * i, flags=0)
        events.extend([final, final, update, update])
        if hint:
            confidence = "header" if hint in ("stun_binding", "turn_control") else (
                "address_port" if hint in ("ssdp", "syncthing_discovery") else "port_hint")
            entry = expected.setdefault(hint, [confidence, 0, 0, 0])
            entry[1] += 1
            entry[2] += 3 * i
            entry[3] += 7 * i
    for mode, seconds in (("observe", "60"), ("observe", "0"), ("count", "60")):
        subprocess.run([str(binary), "--input", "-", "--state-dir", str(state), "--rules", str(RULES),
                        "--mode", mode, "--learning", "--detail-seconds", seconds],
                       input="".join(json.dumps(e) + "\n" for e in events), text=True, check=True)
        status = json.loads((state / "status.json").read_bytes())
        rows = json.loads((state / "records.json").read_bytes())["rows"]
        stats = status["stats"]
        assert stats["known"] == (2 if mode == "observe" else 0), stats
        assert stats["known"] + stats["unknown"] == stats["flows"] == len(cases), stats
        assert not stats["rejected"] and not stats["orphaned"]
        assert not (state / "learn.txt").read_bytes()
        assert "192.0.2.10" not in str(status) and remote not in str(status)
        assert len(status["protocols"]) == (len(expected) if mode == "observe" else 0)
        assert {p["id"]: [p["confidence"], p["flows"], int(p["up_bytes"]), int(p["down_bytes"])]
                for p in status["protocols"]} == (expected if mode == "observe" else {}), status
        for p in status["protocols"]:
            assert p["label"] and (p["id"] != "udp_41641" or p["label"] == "UDP/41641 提示")
        if seconds == "0":
            assert rows == []
            continue
        check_accounting(status, rows)
        assert len(rows) == len(cases)
        for (_, _, _, _, hint, service), row in zip(cases, reversed(rows)):
            if mode == "count":
                hint, service = "", 0
            assert row["id"] == service and row["protocol"] == hint, row
            assert row["protocol_confidence"] == (expected[hint][0] if hint else ""), row


def main():
    binary = (Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "flowloomd").resolve()
    local_tmp = ROOT.parent / ".local"
    local_tmp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=local_tmp) as td:
        state = Path(td) / "state"
        fixture = Path(td) / "samples.ndjson"
        fixture.write_text("\n".join(all_samples()) + "\n", encoding="ascii")
        result = subprocess.run([
            str(binary), "--input", str(fixture), "--state-dir", str(state),
            "--rules", str(RULES),
            "--detail-seconds", "60", "--http",
        ], cwd=ROOT, text=True, capture_output=True, check=False)
        if result.returncode:
            raise SystemExit(result.stderr or f"flowloomd exited {result.returncode}")
        status = json.loads((state / "status.json").read_text(encoding="utf-8"))
        records = json.loads((state / "records.json").read_text(encoding="utf-8"))
        assert status["stats"]["flows"] == SAMPLE_FLOWS, status
        assert status["stats"]["known"] == SAMPLE_KNOWN, status
        assert status["stats"]["rejected"] == 0, status
        assert status["online"] is False and status["rates"] == [], status
        assert status["device_epoch"] == ""
        assert len(status["devices"]) == 1 and status["devices"][0]["client"] == "device-001", status
        assert not (state / "clients.tsv").exists()
        check_accounting(status, records["rows"])
        names = {row["name"] for row in records["rows"]}
        assert {"GitHub", "飞书", "豆包", "腾讯云 DNSPod", "阿里云公共 DNS"} <= names, records
        assert any(row["reason"] == "duplicate_ordinal" for row in records["rows"]), records
        assert any(row["reason"] == "no_rule" and row["host"] == "subdomain.github.com"
                   for row in records["rows"]), records
        assert any(row["dst"] == "223.5.5.5" and row["name"] == "阿里云公共 DNS"
                   for row in records["rows"]), records
        check_reassembly(records["rows"])
        github = next(row for row in records["rows"] if row["sport"] == 50000)
        assert github["up_bytes"] == "125", records
        assert github["down_bytes"] == "240", records
        check_cumulative(binary, Path(td) / "cumulative")
        check_eviction(binary, Path(td) / "eviction")
        check_dns(binary, Path(td) / "dns")
        check_protocols(binary, Path(td) / "protocols")
        check_protocol_totals(binary, Path(td) / "protocol-totals")
    print("app replay passed")

if __name__ == "__main__":
    main()
