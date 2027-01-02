#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Stage independently reviewed exact TLS hosts from local proxy rule lists.

A proxy DOMAIN-SUFFIX can suggest its root name only. Its descendants do not
inherit ownership. Lists never grant HTTP, endpoint or learning permissions.
"""
import argparse
import json
from pathlib import Path
import re

from index import canonical_name, require
from rulec import build, publish
from update_rules import merge, read, suffix_owners
from game_downloads import EXACT_DOWNLOADS

DOMAIN_RE = re.compile(r"(?:DOMAIN|DOMAIN-SUFFIX),([^,\s]+)(?:,.*)?")
GAME_LISTS = ("Game_dl.list", "SteamCN_DL.list", "Game_platform.list", "Game.list", "Xbox.list")

# Game_dl.list also contains third-party downloads and shared infrastructure.
# The Perfect World entries are Steam distribution hints, not proof of play.
STEAM_DOWNLOADS = {
    "dl.steam.clngaa.com", "dl.steam.ksyna.com", "st.dl.bscstorage.net",
    "st.dl.eccdnx.com", "st.dl.pinyuncloud.com", "steampipe.steamcontent.tnkjmec.com",
    "cdn-ali.content.steamchina.com", "cdn-qc.content.steamchina.com",
    "cdn-ws.content.steamchina.com", "csgo.wmsj.cn", "dota2.wmsj.cn", "wmsjsteam.com",
    "steampowered.com.8686c.com", "steamstatic.com.8686c.com", "steamcontent.com",
    "steampipe.akamaized.net", "steambroadcast.akamaized.net", "steamcdn-a.akamaihd.net",
    "steamcommunity-a.akamaihd.net", "steamstore-a.akamaihd.net", "steamusercontent-a.akamaihd.net",
    "steamuserimages-a.akamaihd.net", "steamvideo-a.akamaihd.net",
}

# Explicit (source, file, owner) pairs keep names in mixed lists separate.
# An exact host must also pass the current service and suffix ownership checks.
LISTS = (
    ("clash", "Github.list", 1001, {"github.com", "api.github.com", "github.githubassets.com"}),
    ("clash", "Openai.list", 1034, {"openai.com", "api.openai.com", "platform.openai.com"}),
    ("clash", "Openai.list", 1052, {"chatgpt.com", "chat.openai.com"}),
    ("clash", "claude.list", 1035, {"anthropic.com", "api.anthropic.com"}),
    ("clash", "claude.list", 1051, {"claude.ai"}),
    ("clash", "Xbox.list", 1099, {"xbox.com", "www.xbox.com", "news.xbox.com",
                                 "xboxlive.com", "xboxlive.cn", "xboxservices.com"}),
    ("clash", "Game_dl.list", 1039, STEAM_DOWNLOADS | {"store.steampowered.com", "steamcommunity.com"}),
    ("clash", "Game_dl.list", 3001, {"cdn.ubi.com"}),
    ("clash", "Game_dl.list", 3002, {"pin-river.data.ea.com"}),
    ("clash", "SteamCN_DL.list", 1039, {"api.steampowered.com", "help.steampowered.com",
                                       "cm.steampowered.com", "steamserver.net"}),
    ("clash", "Game_platform.list", 1039, {"s.team", "steam-chat.com", "steamcommunity.com",
                                          "steamcontent.com", "steamgames.com", "steampowered.com",
                                          "steamstatic.com", "steamusercontent.com"}),
    ("clash", "Game_platform.list", 1041, {"blzddist1-a.akamaihd.net", "blzddistkr1-a.akamaihd.net"}),
    ("clash", "Game.list", 1102, {"lolstatic-a.akamaihd.net"}),
    ("clash", "Game.list", 1256, {"api-priconne-redive.cygames.jp", "prd-priconne-redive.akamaized.net"}),
    ("acl", "Netflix.list", 1020, {"netflix.com", "www.netflix.com", "api.netflix.com"}),
    ("acl", "Telegram.list", 1023, {"telegram.org", "t.me", "api.telegram.org", "web.telegram.org"}),
    ("acl", "Microsoft.list", 1006, {"microsoft.com", "www.microsoft.com"}),
    ("acl", "OneDrive.list", 1027, {"onedrive.com", "onedrive.live.com", "api.onedrive.com"}),
    ("acl", "Apple.list", 1007, {"apple.com", "www.apple.com", "www.apple.com.cn"}),
    ("acl", "Bing.list", 1096, {"bing.com", "www.bing.com"}),
)


def read_domains(path, allowed=None):
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        match = DOMAIN_RE.fullmatch(raw.strip())
        if not match:
            continue
        try:
            host = canonical_name(match[1])
        except ValueError:
            continue
        if allowed is None or host in allowed:
            yield host


def audit_games(data, folder):
    """Report literal host coverage before staging. Never trust a list's owner or wildcard."""
    exact, children = {}, {}
    for service in data["services"]:
        for rule in service["rules"]:
            table = exact if rule["match"] == "exact" else children
            key = (canonical_name(rule["domain"]), rule["evidence"], rule["port"])
            require(table.setdefault(key, service["id"]) == service["id"], "ambiguous game audit rule")

    def owner(host, evidence, port):
        sid = exact.get((host, evidence, port))
        while not sid and "." in host:
            host = host.partition(".")[2]
            sid = children.get((host, evidence, port))
        return sid

    report = {}
    for filename in GAME_LISTS:
        path = folder / filename
        if not path.is_file():
            continue
        hosts = sorted(set(read_domains(path)))
        rows = [dict(domain=h, tls=owner(h, "tls", 443), http=owner(h, "http", 80)) for h in hosts]
        report[filename] = dict(names=len(rows), both=sum(bool(r["tls"]) and r["tls"] == r["http"]
                                                         for r in rows), rows=rows)
    require(report, "no local game lists found")
    return report


def stage(data, sources, pending, endpoints=()):
    """Build a review candidate without changing the catalogue's version."""
    build(data)
    services = {s["id"]: s["rules"] for s in data["services"]}
    children = suffix_owners(services)
    children.update({canonical_name(r["domain"]): r["service"] for r in pending
                     if r.get("match") == "subdomains"})
    rules = [r for rows in services.values() for r in rows]
    reserved = rules + data["endpoints"] + pending + list(endpoints)
    next_id = max(r["id"] for r in reserved) + 1
    seen = {canonical_name(r["domain"]) for r in rules + pending}
    imported = []
    for source, filename, sid, allowed in LISTS:
        folder = sources.get(source)
        if not folder or sid not in services:
            continue
        path = folder / filename
        if not path.is_file():
            continue
        for host in sorted(set(read_domains(path, allowed))):
            # Never shadow an existing or pending delegation, even for the
            # same owner. This tool only proposes uncovered exact names.
            if host in seen or any(host.endswith("." + root) for root in children):
                continue
            owner = sid
            if data["version"] >= 19 and host in EXACT_DOWNLOADS:
                parent, owner = EXACT_DOWNLOADS[host]
                if parent != sid or owner not in services:
                    continue
            services[owner].append(dict(id=next_id, domain=host, match="exact", evidence="tls", port=443))
            imported.append(dict(file=filename, service=owner, domain=host, id=next_id))
            seen.add(host)
            next_id += 1
    build(data)
    return imported


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("--clash-dir", type=Path)
    parser.add_argument("--acl-dir", type=Path)
    parser.add_argument("--audit-games", action="store_true",
                        help="report HTTP and TLS owners for local Clash game lists, including pending rules")
    parser.add_argument("--output", type=Path, required=True, help="separate JSON candidate")
    args = parser.parse_args()
    update = args.catalog.with_name("update.json")
    require(args.output.resolve() not in {args.catalog.resolve(), update.resolve()},
            "preserve the source catalogue and update file")
    data = read(args.catalog)
    pending = read(update) if update.exists() else {"hosts": []}
    report = dict(services=len(data["services"]))
    if args.audit_games:
        require(args.clash_dir, "--audit-games requires --clash-dir")
        active = merge(data, pending)[0] if update.exists() else data
        report["games"] = audit_games(active, args.clash_dir)
    imported = stage(data, {"clash": args.clash_dir, "acl": args.acl_dir},
                     pending["hosts"], pending.get("endpoints", []))
    publish(args.output, (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode())
    print(json.dumps(dict(report, imported=imported), indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, RecursionError) as exc:
        raise SystemExit(f"import_public_rules: {exc}") from None
