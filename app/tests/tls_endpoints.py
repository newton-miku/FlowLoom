#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Exercise exact endpoints independently of a particular signed catalogue."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from catalog_replay import no_sni_hello
from samples import client_hello, event

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine/tools"))
from rulec import build  # noqa: E402

ADDRESSES = ("192.0.2.3", "2001:db8::3")
HOST = "web.example"


def catalogue(tcp443):
    # Even if a service is eligible for learning, endpoint-only evidence is not.
    services = [dict(id=8, name="Provider", category="Network", rules=[], learnable=True),
                dict(id=9, name="Website", category="Web", learnable=False,
                     rules=[dict(id=10, domain=HOST, match="exact", evidence="tls", port=443)])]
    endpoints = [dict(id=n*2+i+1, address=addr, protocol="tcp", port=port, service=8)
                 for n, port in enumerate([853, 443] if tcp443 else [853])
                 for i, addr in enumerate(ADDRESSES)]
    return build(dict(namespace=4, version=2 if tcp443 else 1, services=services, endpoints=endpoints))


def replay(daemon, folder, tcp443, mode):
    rules = folder / "service.flr"
    rules.write_bytes(catalogue(tcp443))
    events, expected = [], []
    counters = {"fragments_absent": 0, "fragments_mismatched": 0, "fragments_endpoint": 0}

    def case(addr, port, flags, outcome, parts=(), issued=None, host="", proto="tcp"):
        i = len(expected)+1
        key = dict(abi=1, client="2001:db8::10" if ":" in addr else "192.0.2.10",
                   dst=addr, proto=proto, sport=52000, port=port, cookie=i, born=i)
        if issued is None:
            issued = len(parts)
        for ordinal, (offset, value) in enumerate(parts, 1):
            events.append(event(**key, event="fragment", ordinal=ordinal, offset=offset,
                                fragment=value.hex()))
        final = dict(**key, flags=flags, issued=issued, up_bytes=i, down_bytes=i*2)
        events.extend([event(**final, event="final")]*2 + [event(**final, event="meter")])
        if mode == "count":
            outcome, host = "count_only", ""
        elif outcome == "missing_fragment" or (not parts and issued and outcome == "endpoint"):
            counters["fragments_mismatched" if parts else "fragments_absent"] += 1
            counters["fragments_endpoint"] += outcome == "endpoint"
        expected.append((outcome, host))

    hello = client_hello(HOST)
    ech = hello[:52] + b"\xfe\x0d" + hello[54:]
    for addr in ADDRESSES:
        for port in (443, 853):
            listed = port == 853 or tcp443
            for flags, gap in [(0, "no_syn_ack"), (1, "no_syn_ack"), (3, "no_client_data"),
                               (7, "no_client_data"), (32, "midstream"), (36, "midstream")]:
                case(addr, port, flags, "endpoint" if listed else gap)
            for flags in (3, 7):
                case(addr, port, flags, "endpoint" if listed else "missing_fragment", issued=2)
            for flags in (0, 1, 2, 5):
                case(addr, port, flags, "missing_fragment", issued=1)
            for flags, gap in [(8, "truncated"), (16, "budget"), (128, "budget"),
                               (37, "midstream"), (65, "seq_unverified"), (96, "midstream")]:
                case(addr, port, flags, gap)
            case(addr, port, 3, "endpoint" if listed else "no_host", [(0, no_sni_hello())])
            case(addr, port, 3, "missing_fragment", [(0, hello[:23])], issued=2)
            case(addr, port, 3, "missing_fragment", [(0, hello)], issued=2)
            case(addr, port, 3, "truncated", [(0, hello[:-1])])
            case(addr, port, 3, "overlap_conflict", [(0, hello), (0, b"x")])
            case(addr, port, 3, "malformed", [(0, b"invalid")])
            case(addr, port, 3, "ech_outer_only", [(0, ech)])
            case(addr, port, 3, "no_rule", [(0, client_hello("unlisted.example"))],
                 host="unlisted.example")
            case(addr, port, 3, "website" if port == 443 else "no_rule",
                 [(23, hello[23:]), (0, hello[:23]), (0, hello[:23])], host=HOST)
            case(addr, port, 0, "udp_443" if port == 443 else "udp_other", proto="udp")
        case(addr, 8443, 0, "tcp_other")
    for addr in ("192.0.2.4", "2001:db8::4"):
        case(addr, 443, 1, "no_syn_ack")
        case(addr, 443, 3, "no_client_data")
        case(addr, 443, 3, "missing_fragment", issued=2)

    state = folder / "state"
    subprocess.run([daemon, "--input", "-", "--state-dir", state, "--rules", rules,
                    "--mode", mode, "--detail-seconds", "60", "--learning"],
                   input="\n".join(events)+"\n", text=True, check=True, timeout=15)
    status = json.loads((state / "status.json").read_bytes())
    stats = status["stats"]
    rows = json.loads((state / "records.json").read_bytes())["rows"]
    assert not (state / "learn.txt").read_bytes()
    assert stats["flows"] == len(expected) == len(rows) and not stats["rejected"]
    assert all(stats[k] == n for k, n in counters.items()), (stats, counters)
    for (want, host), row in zip(expected, reversed(rows)):
        sid = {"endpoint": 8, "website": 9}.get(want, 0)
        assert row["id"] == sid and row["host"] == host, (want, row)
        if sid:
            assert row["evidence"] == ("endpoint" if sid == 8 else "tls_sni"), row
            assert row["reason"] == "none" and not row["gap"]
        else:
            assert (row["gap"] or row["reason"]) == want, (want, row)
        if row["proto"] == "tcp" and row["port"] == 443:
            assert not row["protocol"] and not row["protocol_confidence"]
    assert stats["known"] == sum(1 for r in rows if r["id"])
    assert stats["unknown"] == sum(r["flows"] for r in status["reasons"])
    for side in ("up_bytes", "down_bytes"):
        assert int(stats["unknown_"+side]) == sum(int(r[side]) for r in rows if not r["id"])
    return len(rows)


if __name__ == "__main__":
    daemon = Path(sys.argv[1]).resolve()
    work = ROOT / ".local"
    work.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=work, prefix="fl-tls-") as temp:
        total = sum(replay(daemon, Path(temp), has443, mode)
                    for has443 in (False, True) for mode in ("observe", "count"))
    print(f"Exact TCP/443 and /853 endpoint fallback, SNI precedence and loss accounting passed ({total})")
