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
from update_rules import covered_by_other_service, read, tls_children

DOMAIN_RE = re.compile(r"(?:DOMAIN|DOMAIN-SUFFIX),([^,\s]+)(?:,.*)?")

# Explicit (source, file, owner) pairs keep names in mixed lists separate.
# An exact host must also pass the current service and suffix ownership checks.
LISTS = (
    ("clash", "Github.list", 1001, {"github.com", "api.github.com", "github.githubassets.com"}),
    ("clash", "Openai.list", 1034, {"openai.com", "api.openai.com", "platform.openai.com"}),
    ("clash", "Openai.list", 1052, {"chatgpt.com", "chat.openai.com"}),
    ("clash", "claude.list", 1035, {"anthropic.com", "api.anthropic.com"}),
    ("clash", "claude.list", 1051, {"claude.ai"}),
    ("clash", "Xbox.list", 1099, {"xbox.com", "www.xbox.com", "news.xbox.com"}),
    ("clash", "Game_dl.list", 1039, {"store.steampowered.com", "steamcommunity.com"}),
    ("clash", "SteamCN_DL.list", 1039, {"api.steampowered.com", "help.steampowered.com"}),
    ("acl", "Netflix.list", 1020, {"netflix.com", "www.netflix.com", "api.netflix.com"}),
    ("acl", "Telegram.list", 1023, {"telegram.org", "t.me", "api.telegram.org", "web.telegram.org"}),
    ("acl", "Microsoft.list", 1006, {"microsoft.com", "www.microsoft.com"}),
    ("acl", "OneDrive.list", 1027, {"onedrive.com", "onedrive.live.com", "api.onedrive.com"}),
    ("acl", "Apple.list", 1007, {"apple.com", "www.apple.com", "www.apple.com.cn"}),
    ("acl", "Bing.list", 1096, {"bing.com", "www.bing.com"}),
)


def read_domains(path, allowed):
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        match = DOMAIN_RE.fullmatch(raw.strip())
        if not match:
            continue
        try:
            host = canonical_name(match[1])
        except ValueError:
            continue
        if host in allowed:
            yield host


def stage(data, sources, pending):
    """Build a review candidate without changing the catalogue's version."""
    build(data)
    services = {s["id"]: s["rules"] for s in data["services"]}
    children = tls_children(services)
    rules = [r for rows in services.values() for r in rows]
    reserved = rules + data["endpoints"] + pending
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
            if host in seen or covered_by_other_service(host, sid, children):
                continue
            services[sid].append(dict(id=next_id, domain=host, match="exact", evidence="tls", port=443))
            imported.append(dict(file=filename, service=sid, domain=host, id=next_id))
            seen.add(host)
            next_id += 1
    build(data)
    return imported


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("--clash-dir", type=Path)
    parser.add_argument("--acl-dir", type=Path)
    parser.add_argument("--output", type=Path, required=True, help="separate JSON candidate")
    args = parser.parse_args()
    update = args.catalog.with_name("update.json")
    require(args.output.resolve() not in {args.catalog.resolve(), update.resolve()},
            "preserve the source catalogue and update file")
    data = read(args.catalog)
    pending = read(update)["hosts"] if update.exists() else []
    imported = stage(data, {"clash": args.clash_dir, "acl": args.acl_dir}, pending)
    publish(args.output, (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode())
    print(json.dumps(dict(services=len(data["services"]), imported=imported), indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, KeyError, RecursionError) as exc:
        raise SystemExit(f"import_public_rules: {exc}") from None
