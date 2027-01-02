#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Offline game list audit and exact-host candidate checks."""
from copy import deepcopy
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from import_public_rules import STEAM_DOWNLOADS, audit_games, stage  # noqa: E402
from update_rules import RULES, merge, read  # noqa: E402


def main():
    if not __debug__:
        raise SystemExit("game list checks require Python assertions")
    base = read(RULES / "services.json")
    update = read(RULES / "update.json")
    active, _ = merge(base, update)
    assert len(STEAM_DOWNLOADS) == 23 and "dl.steam.clngaa.com" in STEAM_DOWNLOADS
    with TemporaryDirectory() as directory:
        folder = Path(directory)
        path = folder / "Game_dl.list"
        path.write_text("".join(f"DOMAIN-SUFFIX,{h}\n" for h in sorted(STEAM_DOWNLOADS)) +
                        "DOMAIN,DL.STEAM.CLNGAA.COM.\nDOMAIN-KEYWORD,steamstore\n"
                        "IP-CIDR,192.0.2.0/24\nDOMAIN-SUFFIX,*.invalid\n"
                        "DOMAIN-SUFFIX,szbdyd.com\nDOMAIN,other.clngaa.com\n"
                        "DOMAIN,customer.akamaihd.net\nDOMAIN,cache1-syd1.steamcontent.com\n",
                        encoding="utf-8-sig")
        sources = {"clash": folder}
        candidate = deepcopy(base)
        proposed = stage(candidate, sources, [])
        assert len(proposed) == 23
        assert {(r["service"], r["domain"]) for r in proposed} == {(1039, h) for h in STEAM_DOWNLOADS}
        steam = next(s for s in candidate["services"] if s["id"] == 1039)
        assert all((r["match"], r["evidence"], r["port"]) == ("exact", "tls", 443)
                   for r in steam["rules"][-23:])
        assert candidate["endpoints"] == base["endpoints"] and not stage(candidate, sources, [])
        assert not stage(deepcopy(base), sources, update["hosts"], update["endpoints"])
        assert not stage(deepcopy(active), sources, [])
        assert audit_games(base, folder)[path.name]["both"] == 0
        partial = audit_games(candidate, folder)[path.name]
        assert partial["both"] == 0 and sum(r["tls"] == 1039 for r in partial["rows"]) == 23
        latest = audit_games(active, folder)[path.name]
        assert latest["names"] == 27 and latest["both"] == 24
        assert {r["domain"] for r in latest["rows"] if r["http"] == r["tls"] == 1039} == (
            STEAM_DOWNLOADS | {"cache1-syd1.steamcontent.com"})
        # An exact proposal must not override another owner's pending HTTP-only
        # delegation. Reserve endpoint IDs when selecting the next rule ID.
        pending = [dict(domain="steamchina.com", service=1040, match="subdomains", evidence="http", id=300001)]
        proposed = stage(deepcopy(base), sources, pending, [dict(id=310001)])
        assert len(proposed) == 20 and min(r["id"] for r in proposed) == 310002
        assert not any(r["domain"].endswith(".steamchina.com") for r in proposed)
    print("Game list checks passed for staging, pending ownership and HTTP/TLS coverage")


if __name__ == "__main__":
    main()
