#!/usr/bin/env python3
"""Structural and conservative ownership checks for the public catalogue."""
import collections
import json
from pathlib import Path


def main() -> None:
    path = Path(__file__).parents[1] / "rules" / "services.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    services = data["services"]
    assert len({s["id"] for s in services}) == len(services)

    rule_ids = [r["id"] for s in services for r in s["rules"]]
    endpoint_ids = [e["id"] for e in data["endpoints"]]
    assert len(rule_ids) == len(set(rule_ids))
    assert len(endpoint_ids) == len(set(endpoint_ids))
    assert not set(rule_ids) & set(endpoint_ids)

    owners = collections.defaultdict(set)
    for service in services:
        for rule in service["rules"]:
            key = (rule["domain"], rule["match"], rule["evidence"], rule["port"])
            owners[key].add(service["id"])
            assert not (
                rule["match"] == "subdomains"
                and rule["domain"] in {
                    "github.io", "git.io", "mihoyo.com", "hoyoverse.com",
                    "azureedge.net", "windows.net", "cloudfront.net",
                }
            )
    assert all(len(service_ids) == 1 for service_ids in owners.values())

    assert any(
        rule["domain"] == "api.perplexity.ai"
        for service in services
        for rule in service["rules"]
    )
    assert any(
        rule["domain"] == "dns.google" and rule["port"] == 853
        for service in services
        for rule in service["rules"]
    )
    print(
        f"catalog checks passed services={len(services)} "
        f"rules={len(rule_ids)} endpoints={len(data['endpoints'])}"
    )


if __name__ == "__main__":
    main()
