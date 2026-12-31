#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Import a small, reviewed subset of public domain lists into services.json.

The importer consumes only DOMAIN and DOMAIN-SUFFIX records. It deliberately
does not import DOMAIN-KEYWORD, IP-CIDR, ad-block lists, or opaque OAF feature
files because those inputs are either too broad for application attribution or
cannot be audited as a stable public source. The generated catalogue remains a
FlowLoom-owned normalized representation.
"""
import argparse
import json
from pathlib import Path
import re

from index import canonical_name

DOMAIN_RE = re.compile(r"^(DOMAIN|DOMAIN-SUFFIX),([^,\s]+)(?:,.*)?$")

# Public lists with focused application scope. The OAF implementation is used
# as an architectural reference only. Its binary/online feature libraries are
# intentionally excluded from this public catalogue. These lists are input
# hints, not an authority for ownership of shared CDN or cloud domains.
LISTS = {
    "Github.list": 1001,
    "Openai.list": 1034,
    "claude.list": 1051,
    "Netflix.list": 1020,
    "Telegram.list": 1023,
    "Microsoft.list": 1006,
    "OneDrive.list": 1027,
    "Apple.list": 1007,
    "Bing.list": 1096,
    "Xbox.list": 1099,
    "Game_dl.list": 1039,
    "SteamCN_DL.list": 1039,
}

# Shared infrastructure is intentionally excluded from a single-app match.
# Keep this conservative because a broad suffix can mislabel unrelated apps.
EXCLUDE = {
    "challenges.cloudflare.com", "featuregates.org", "identrust.com",
    "intercom.io", "js.intercomcdn.com", "invoice.stripe.com",
    "stripe.com", "cdn.auth0.com", "fast.com",
    "github.io", "git.io", "githubusercontent.com", "githubapp.com",
    "azure.com", "azureedge.net", "trafficmanager.net", "windows.net",
    "microsoftonline.com", "office.com", "office.net", "sharepoint.com",
    "cloudfront.net", "akamaized.net", "fastly.net",
}

MANUAL = {
    1101: {
        "name": "地下城与勇士", "category": "游戏", "learnable": False,
        "domains": ["dnf.qq.com", "dnf.game.qq.com"],
        "source": "public application name reference and manually reviewed domain",
    },
    1104: {
        "name": "原神", "category": "游戏", "learnable": False,
        "domains": ["ys.mihoyo.com", "genshin.hoyoverse.com"],
        "source": "public application domains, manually reviewed",
    },
    1046: {
        "name": "钉钉", "category": "办公", "learnable": False,
        "domains": ["dingtalk.com"],
        "source": "public application domain, manually reviewed",
    },
}


def read_domains(path):
    for raw in Path(path).read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or line.startswith("//"):
            continue
        match = DOMAIN_RE.match(line)
        if not match:
            continue
        kind, value = match.groups()
        value = value.lower().rstrip(".")
        if value in EXCLUDE or "*" in value or "/" in value or ":" in value:
            continue
        try:
            canonical_name(value)
        except ValueError:
            continue
        yield kind, value


def add_rule(service, domain, kind, next_id):
    rules = service["rules"]
    match = "subdomains" if kind == "DOMAIN-SUFFIX" else "exact"
    for evidence in ("tls", "http"):
        key = (domain, match, evidence, 443 if evidence == "tls" else 80)
        if any((r["domain"], r["match"], r["evidence"], r["port"]) == key for r in rules):
            continue
        rules.append({"id": next_id[0], "domain": domain, "match": match,
                      "evidence": evidence, "port": key[3]})
        next_id[0] += 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("catalog", type=Path)
    parser.add_argument("--clash-dir", type=Path)
    parser.add_argument("--acl-dir", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    data = json.loads(args.catalog.read_text(encoding="utf-8"))
    services = {row["id"]: row for row in data["services"]}
    next_id = [max((r["id"] for s in services.values() for r in s["rules"]), default=100000) + 1]
    imported = []
    for filename, service_id in LISTS.items():
        base = args.clash_dir if filename in {"Github.list", "Openai.list", "claude.list", "Xbox.list", "Game_dl.list", "SteamCN_DL.list"} else args.acl_dir
        if not base:
            continue
        path = base / filename
        if not path.is_file() or service_id not in services:
            continue
        before = len(services[service_id]["rules"])
        for kind, domain in read_domains(path):
            add_rule(services[service_id], domain, kind, next_id)
        if len(services[service_id]["rules"]) != before:
            imported.append({"file": str(path), "service": service_id,
                             "added": len(services[service_id]["rules"]) - before})
    for service_id, meta in MANUAL.items():
        if service_id not in services:
            services[service_id] = {"id": service_id, "name": meta["name"],
                                    "category": meta["category"],
                                    "learnable": meta["learnable"], "rules": []}
        service = services[service_id]
        before = len(service["rules"])
        for domain in meta["domains"]:
            # Explicit application hosts are safer than importing an entire
            # organization suffix. The catalogue can add subdomains later
            # after a host has been reviewed.
            add_rule(service, domain, "DOMAIN", next_id)
        if len(service["rules"]) != before:
            imported.append({"manual": meta["source"], "service": service_id,
                             "added": len(service["rules"]) - before})
    data["services"] = [services[key] for key in sorted(services)]
    output = args.output or args.catalog
    output.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"services": len(data["services"]), "imported": imported}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
