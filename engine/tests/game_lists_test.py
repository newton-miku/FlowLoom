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
from update_test import split_v19  # noqa: E402
from game_downloads import DOWNLOADS  # noqa: E402


def main():
    if not __debug__:
        raise SystemExit("game list checks require Python assertions")
    builtin = read(RULES / "services.json")
    update = read(RULES / "update-v18.json")
    base = split_v19(builtin, update)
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
        with path.open("a", encoding="utf-8") as f:
            f.write("DOMAIN-SUFFIX,cdn.ubi.com\nDOMAIN-SUFFIX,pin-river.data.ea.com\n")
        current, _ = merge(builtin, read(RULES / "update.json"))
        for catalog in (builtin, current):
            report = audit_games(catalog, folder)[path.name]
            assert report["both"] == 26
            hits = {r["domain"]: r["tls"] for r in report["rows"] if r["tls"] == r["http"]}
            assert hits["cdn.ubi.com"] == 3001 and hits["pin-river.data.ea.com"] == 3002
            assert hits["dl.steam.clngaa.com"] == hits["cdn-ali.content.steamchina.com"] == 5001
            assert hits["steamstore-a.akamaihd.net"] == hits["steambroadcast.akamaized.net"] == 1039
            assert not hits.get("szbdyd.com") and not hits.get("other.clngaa.com")
            by_id = {s["id"]: s for s in catalog["services"]}
            for sid, (parent, label, hosts) in DOWNLOADS.items():
                service = by_id[sid]
                assert service["learnable"] and service["name"] == label and service["category"] == "游戏下载"
                if parent:
                    assert by_id[parent]["learnable"] and by_id[parent]["category"] == "游戏"
                actual = {(("*." if r["match"] == "subdomains" else "") + r["domain"],
                           r["evidence"], r["port"]) for r in service["rules"]}
                assert actual == {(h, kind, port) for h in hosts.split()
                                  for kind, port in (("tls", 443), ("http", 80))}
        # An exact, reviewed exception cannot be generalized to other tenants,
        # siblings, child labels or unreviewed platform suffixes.
        for host in ("unrelated.steampowered.com", "other.cdn-qc.content.steamchina.com",
                     "media.cdn.ubi.com", "login.xboxlive.com", "new.steamcontent.com"):
            patch = dict(base=19, version=21, hosts=[dict(id=800001, service=5002, domain=host)])
            try:
                merge(builtin, patch)
            except ValueError as exc:
                assert "host belongs to another service" in str(exc)
            else:
                raise AssertionError(host)
    print("Game list checks passed for staging, pending ownership and HTTP/TLS coverage")


if __name__ == "__main__":
    main()
