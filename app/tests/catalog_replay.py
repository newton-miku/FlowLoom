#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Check each public rule against the actual daemon, including the SDK binary."""
from collections import Counter
import ipaddress
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from samples import client_hello, event

ROOT = Path(__file__).resolve().parents[2]


def domain_cases(services):
    # All shipped hosts are exact. A deliberate change of match semantics
    # needs its own positive and negative fixtures before it ships.
    for service in services:
        for rule in service["rules"]:
            assert rule["match"] == "exact", rule
            host = rule["domain"]
            port = rule["port"]
            for name, sid in ((host, service["id"]), ("fl-test." + host, 0),
                              (host + ".invalid", 0)):
                if rule["evidence"] == "tls":
                    payload = client_hello(name)
                    evidence = "tls_sni"
                else:
                    assert rule["evidence"] == "http", rule
                    payload = f"GET / HTTP/1.1\r\nHost: {name}\r\n\r\n".encode("ascii")
                    evidence = "http_host"
                yield ("198.51.100.20", "tcp", port, payload, name, sid, evidence)


def endpoint_cases(endpoints):
    for rule in endpoints:
        for port, sid in ((rule["port"], rule["service"]), (5353, 0)):
            yield (rule["address"], rule["protocol"], port, b"", "", sid,
                   "endpoint" if sid else "none")


def replay_catalog(run, rules):
    if not __debug__:
        raise SystemExit("catalogue checks require Python assertions")
    data = json.loads((ROOT / "engine/rules/services.json").read_bytes())
    names = {s["id"]: s["name"] for s in data["services"]}
    names[0] = ""
    cases = list(domain_cases(data["services"])) + list(endpoint_cases(data["endpoints"]))
    totals = Counter()
    work = ROOT / ".local" if sys.platform == "win32" else None
    if work is not None:
        work.mkdir(exist_ok=True)
    # Use one source port for every domain and deliberately reuse tuples
    # across unrelated applications. Only the connection generation changes.
    # Stay below the 256-row detail ring so every result can be inspected.
    for base in range(0, len(cases), 200):
        batch = cases[base:base + 200]
        events, expected = [], []
        for generation, (dst, proto, port, payload, host, sid, evidence) in enumerate(batch, 1):
            client = "2001:db8::10" if ":" in dst else "192.0.2.10"
            key = dict(abi=1, client=client, dst=dst, proto=proto, sport=53000,
                       port=port, cookie=generation, born=1000 + generation)
            if payload:
                events.append(event(**key, event="fragment", ordinal=1, offset=0,
                                    fragment=payload.hex()))
            events.append(event(**key, event="final", issued=int(bool(payload)),
                                flags=3 if payload else 0, up_bytes=generation, down_bytes=42))
            reason = "none" if sid else ("no_rule" if host else "no_endpoint_rule")
            expected.append((host, ipaddress.ip_address(dst), proto, port, sid, names[sid],
                             reason, evidence, str(generation)))
            totals[evidence if sid else "unknown"] += 1
        with tempfile.TemporaryDirectory(dir=work, prefix="fl-catalog-") as tmp:
            state = Path(tmp) / "state"
            run("--input", "-", "--state-dir", state, "--rules", rules, "--http",
                "--detail-seconds", "60", "--profile", "tiny", input="\n".join(events) + "\n")
            stats = json.loads((state / "status.json").read_bytes())["stats"]
            records = json.loads((state / "records.json").read_bytes())
            assert stats["flows"] == len(batch) and len(records["rows"]) == len(batch), stats
            assert not (stats["rejected"] or stats["orphaned"] or records["evicted"]), stats
            for want, row in zip(expected, reversed(records["rows"])):
                got = (row["host"], ipaddress.ip_address(row["dst"]), row["proto"], row["port"],
                       row["id"], row["name"], row["reason"], row["evidence"], row["up_bytes"])
                assert want == got, (want, got)
    print(f"Catalogue replay: {len(cases)} cases with per-flow checks {dict(totals)}")


if __name__ == "__main__":
    daemon = Path(sys.argv[1]).resolve()

    def native(*args, **opts):
        return subprocess.run([daemon, *args], text=True, check=True, timeout=30, **opts)

    replay_catalog(native, ROOT / "engine/build/services.flr")
