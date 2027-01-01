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
    cases = [
        # flags 1 and 2 mean request evidence only for UDP to port 3478.
        ("udp", 3478, 1, b"", "stun_binding"),
        ("udp", 3478, 2, b"", "turn_control"),
        ("udp", 3478, 3, b"", "udp_other"),
        ("udp", 3478, 0, b"", "udp_other"),
        ("udp", 3479, 1, b"", "udp_other"),
        ("tcp", 3478, 2, b"", "tcp_other"),
        ("tcp", 853, 32, b"", "endpoint"),
        ("tcp", 853, 96, b"", "midstream"),
        ("tcp", 853, 65, b"", "seq_unverified"),
        ("tcp", 853, 32, b"x", "midstream"),
        ("tcp", 853, 3, client_hello("unlisted.example"), "no_rule"),
        ("tcp", 853, 3, client_hello("dns.alidns.com")[:-1], "truncated"),
        ("tcp", 853, 3, b"invalid", "malformed"),
        ("tcp", 853, 3, client_hello("name.test")[:52] + b"\xfe\x0d" +
         client_hello("name.test")[54:], "ech_outer_only"),
        ("tcp", 853, 32, b"", "midstream"),  # unlisted address
    ]
    events = []
    for i, (proto, port, flags, payload, want) in enumerate(cases, 1):
        key = dict(abi=1, client="192.0.2.10", dst="223.5.5.5" if i < len(cases) else "192.0.2.1",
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
        for kind in ("stun_binding", "turn_control"):
            gaps = [g for g in status["gaps"] if g["reason"] == kind]
            assert gaps == ([dict(reason=kind, flows=1, up_bytes="50", down_bytes="60")]
                            if mode == "observe" else []), gaps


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
    print("app replay passed")

if __name__ == "__main__":
    main()
