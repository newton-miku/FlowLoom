#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Build a full compatible FLR image from reviewed, additive exact HTTPS rules."""
import argparse
from copy import deepcopy
import json
from pathlib import Path

from index import canonical_name, require
from rulec import MAX_INPUT, build, decode, integer, keys, publish

RULES = Path(__file__).resolve().parents[1] / "rules"


def tls_children(services):
    """Index the existing strict suffix owners for candidate TLS/443 hosts."""
    owners = {}
    for sid, rules in services.items():
        for rule in rules:
            if (rule["match"], rule["evidence"], rule["port"]) == ("subdomains", "tls", 443):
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


def merge(base, patch):
    build(base)
    keys(patch, "base version hosts")
    require(integer(patch["base"], "base") == base["version"], "wrong base revision")
    version = integer(patch["version"], "version", 2147483647)
    require(version > base["version"], "revision must increase")
    require(isinstance(patch["hosts"], list) and patch["hosts"], "empty update")
    result = deepcopy(base)
    result["version"] = version
    services = {s["id"]: s["rules"] for s in result["services"]}
    children = tls_children(services)
    seen = {canonical_name(r["domain"]) for rules in services.values() for r in rules}
    for row in patch["hosts"]:
        keys(row, "id service domain")
        sid = integer(row["service"], "service")
        require(sid in services, "unknown service")
        host = canonical_name(row["domain"])
        require(host == row["domain"] and host not in seen, "non-canonical or duplicate host")
        require(not covered_by_other_service(host, sid, children), "host belongs to another service")
        seen.add(host)
        services[sid].append(dict(id=integer(row["id"], "rule"), domain=host,
                                  match="exact", evidence="tls", port=443))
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
