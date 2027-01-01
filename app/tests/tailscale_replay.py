#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Replay exact UDP signatures, overlapping TCP flags and late meter changes."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def run(binary, mode, state):
    cases = [
        ("udp", 50000, 3478, 3, 0, "stun_software", "stun_binding"),
        ("udp", 41641, 3478, 3, 0, "stun_software", "stun_binding"),
        ("udp", 50001, 41641, 4, 0, "disco_magic", "tailscale_disco"),
        ("udp", 41641, 12345, 4, 0, "disco_magic", "tailscale_disco"),
        ("udp", 41641, 53, 4, 0, "none", "dns"),
        ("udp", 41641, 3478, 4, 0, "none", ""),
        ("udp", 50000, 41641, 3, 0, "none", "udp_41641"),
        ("udp", 50000, 41641, 4, 1, "none", "udp_41641"),
        ("udp", 50000, 3478, 3, 1, "none", ""),
        ("udp", 50000, 3478, 11, 0, "none", ""),
        ("udp", 50000, 3479, 3, 0, "none", ""),
        ("tcp", 50000, 3478, 3, 0, "none", ""),
        ("tcp", 50000, 41641, 4, 0, "none", ""),
    ]
    events = []
    for i, (proto, sport, port, flags, issued, _, _) in enumerate(cases, 1):
        client, dst = ("192.0.2.10", "198.51.100.10") if i % 2 else ("2001:db8::1", "2001:db8::2")
        final = dict(abi=1, client=client, dst=dst, proto=proto, sport=sport, port=port,
                     cookie=i, born=1000+i, flags=flags, issued=issued, event="final",
                     up_bytes=100, down_bytes=150)
        update = dict(final, event="meter", flags=0, up_bytes=150, down_bytes=200)
        events.extend([final, final, update, update])
    subprocess.run([binary, "--input", "-", "--state-dir", state, "--rules",
                    ROOT / "engine/build/services.flr", "--mode", mode, "--learning",
                    "--detail-seconds", "60"], check=True, text=True,
                   input="".join(json.dumps(e) + "\n" for e in events))
    status = json.loads((state / "status.json").read_bytes())
    rows = json.loads((state / "records.json").read_bytes())["rows"]
    assert len(rows) == status["stats"]["flows"] == len(cases), status
    assert status["stats"]["known"] == (4 if mode == "observe" else 0), status
    assert not (state / "learn.txt").read_bytes()
    for case, row in zip(cases, reversed(rows)):
        evidence, protocol = case[-2:] if mode == "observe" else ("none", "")
        assert row["id"] == (1005 if evidence != "none" else 0), row
        assert row["evidence"] == evidence and row["protocol"] == protocol, row
        assert not row["host"] and (row["up_bytes"], row["down_bytes"]) == ("150", "200"), row
    if mode == "observe":
        assert status["services"] == [dict(id=1005, name="Tailscale", flows=4,
                                            up_bytes="600", down_bytes="800")], status
        for kind in ("stun_binding", "tailscale_disco"):
            p = next(p for p in status["protocols"] if p["id"] == kind)
            assert (p["flows"], p["up_bytes"], p["down_bytes"]) == (2, "300", "400"), p
    else:
        assert status["services"] == status["protocols"] == [], status


if __name__ == "__main__":
    exe = Path(sys.argv[1]).resolve()
    work = ROOT / ".local"
    work.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=work) as tmp:
        for mode in ("observe", "count"):
            run(exe, mode, Path(tmp) / mode)
    print("Tailscale UDP evidence replay passed")
