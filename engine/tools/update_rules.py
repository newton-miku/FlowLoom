#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Build a full compatible FLR image from reviewed host and exact endpoint additions."""
import argparse
from copy import deepcopy
import json
from pathlib import Path

from game_downloads import EXACT_DOWNLOADS
from index import canonical_name, require
from rulec import MAX_INPUT, build, decode, integer, keys, publish

RULES = Path(__file__).resolve().parents[1] / "rules"

# A DOMAIN-SUFFIX in a routing list is insufficient to delegate a subtree.
# Keep the reviewed boundaries independent of the update file. See RULE_SOURCES_V18.md.
REVIEWED_SUBDOMAINS = {
    1039: {"steamcontent.com", "steamserver.net", "steamchina.com", "steamstatic.com",
           "steampowered.com", "steamcommunity.com", "steamusercontent.com",
           "steam-chat.com", "wmsjsteam.com"},
    1041: {"cdn.blizzard.com"},
    1098: {"dl.playstation.net"},
    1099: {"xboxlive.com", "xboxlive.cn", "xboxservices.com"},
    1100: {"hac.lp1.d4c.nintendo.net", "hac.p01.d4c.nintendo.net",
           "hac.lp1.eshop.nintendo.net", "hac.p01.eshop.nintendo.net"},
}


def suffix_owners(services):
    """Disallow reassigning a delegated suffix, even on another protocol."""
    owners = {}
    for sid, rules in services.items():
        for rule in rules:
            if rule["match"] == "subdomains":
                domain = canonical_name(rule["domain"])
                require(owners.setdefault(domain, sid) == sid, "ambiguous suffix owner")
    return owners


def covered_by_other_service(host, sid, children):
    """Walk complete parent labels. Partial string suffixes never match."""
    parent = host.partition(".")[2]
    while "." in parent:
        if children.get(parent, sid) != sid:
            return True
        parent = parent.partition(".")[2]
    return False


def add_endpoints(result, rows):
    """Extend reviewed DNS services to TCP/443 only on their existing addresses."""
    # Require both an independently reviewed TCP/443 address and the same
    # non-learning owner on TCP/853. New resolvers never qualify by default.
    reviewed = {
        2002: {"223.5.5.5", "223.6.6.6", "2400:3200::1", "2400:3200:baba::1"},
        2003: {"8.8.8.8", "8.8.4.4", "2001:4860:4860::8888", "2001:4860:4860::8844"},
    }
    allowed = {s["id"] for s in result["services"]
               if s["id"] in reviewed and s["category"] == "DNS" and not s["learnable"]}
    addresses = {(r["service"], r["address"]) for r in result["endpoints"]
                 if r["service"] in allowed and r["address"] in reviewed[r["service"]]
                 and (r["protocol"], r["port"]) == ("tcp", 853)}
    for row in rows:
        keys(row, "id address protocol port service")
        sid = integer(row["service"], "service")
        require(row["protocol"] == "tcp" and integer(row["port"], "port") == 443,
                "expected a TCP/443 endpoint")
        require(isinstance(row["address"], str) and (sid, row["address"]) in addresses,
                "unreviewed DNS address or service")
        result["endpoints"].append(dict(row))


def merge(base, patch):
    build(base)
    with_endpoints = isinstance(patch, dict) and "endpoints" in patch
    keys(patch, "base version hosts endpoints" if with_endpoints else "base version hosts")
    require(integer(patch["base"], "base") == base["version"], "wrong base revision")
    version = integer(patch["version"], "version", 2147483647)
    require(version > base["version"], "revision must increase")
    endpoints = patch.get("endpoints", [])
    require(isinstance(patch["hosts"], list) and isinstance(endpoints, list), "expected update arrays")
    require(patch["hosts"] or endpoints, "empty update")
    result = deepcopy(base)
    result["version"] = version
    services = {s["id"]: s["rules"] for s in result["services"]}
    owners, seen = {}, set()
    exceptions = set()
    original_children = suffix_owners(services)
    for sid, rules in services.items():
        for rule in rules:
            domain = canonical_name(rule["domain"])
            require(owners.setdefault(domain, sid) == sid, "ambiguous host owner")
            seen.add((domain, rule["match"], rule["evidence"], rule["port"]))
    if base["version"] >= 19:
        for host, (parent, download) in EXACT_DOWNLOADS.items():
            if not parent or owners.get(host) != download or host in original_children:
                continue
            if all((host, "exact", evidence, port) in seen for evidence, port in
                   (("http", 80), ("tls", 443))):
                exceptions.add((host, parent, download))
    for row in patch["hosts"]:
        # Legacy three-field entries remain TLS/443. There is no arbitrary port,
        # wildcard or protocol inference in a reviewed domain update.
        fields = "id service domain"
        for optional in ("evidence", "match"):
            if isinstance(row, dict) and optional in row:
                fields += " " + optional
        keys(row, fields)
        evidence = row.get("evidence", "tls")
        require(evidence in ("tls", "http"), "invalid update evidence")
        match = row.get("match", "exact")
        require(match in ("exact", "subdomains"), "invalid update match")
        port = 443 if evidence == "tls" else 80
        sid = integer(row["service"], "service")
        require(sid in services, "unknown service")
        host = canonical_name(row["domain"])
        key = (host, match, evidence, port)
        require(host == row["domain"] and key not in seen, "non-canonical or duplicate host")
        require(owners.setdefault(host, sid) == sid, "host belongs to another service")
        if match == "subdomains":
            require(host in REVIEWED_SUBDOMAINS.get(sid, ()), "unreviewed suffix or service")
        seen.add(key)
        services[sid].append(dict(id=integer(row["id"], "rule"), domain=host,
                                  match=match, evidence=evidence, port=port))
    # Check the final union in both directions, including pre-existing children
    # and hosts added before their parent in this patch, across both protocols.
    children = suffix_owners(services)
    for host, sid in owners.items():
        if not covered_by_other_service(host, sid, children):
            continue
        # Exact first, then the longest suffix. A parent introduced by
        # this patch, an extra suffix or a sibling never gets an exception.
        ancestor = host.partition(".")[2]
        while "." in ancestor:
            owner = children.get(ancestor, sid)
            if owner != sid:
                require((host, owner, sid) in exceptions and original_children.get(ancestor) == owner
                        and host not in children, "host belongs to another service")
            ancestor = ancestor.partition(".")[2]
    if endpoints:
        add_endpoints(result, endpoints)
    image = build(result)
    require(len(image) <= 1 << 20, "update exceeds 1 MiB")
    return result, image


def read(path):
    with path.open("rb") as stream:
        return decode(stream.read(MAX_INPUT + 1))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--source", type=Path, default=RULES / "services.json")
    cli.add_argument("--update", type=Path, default=RULES / "update.json")
    cli.add_argument("--json", type=Path, help="save expanded catalogue for replay")
    cli.add_argument("--flr", type=Path, required=True, help="full update image")
    args = cli.parse_args()
    paths = [p.resolve() for p in vars(args).values() if p is not None]
    require(len(paths) == len(set(paths)), "paths must be distinct")
    obj, image = merge(read(args.source), read(args.update))
    if args.json:
        publish(args.json, (json.dumps(obj, ensure_ascii=False, indent=2) + "\n").encode())
    publish(args.flr, image)
    domains = sum(len(s["rules"]) for s in obj["services"])
    print(f"{args.flr} {len(image)} bytes version={obj['version']} services={len(obj['services'])} "
          f"domain_rules={domains} endpoints={len(obj['endpoints'])}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, RecursionError) as exc:
        raise SystemExit(f"update_rules: {exc}") from None
