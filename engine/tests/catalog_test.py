#!/usr/bin/env python3
"""Structural and conservative ownership checks for the public catalogue."""
import collections
import csv
import json
from pathlib import Path
import struct
import sys
import unicodedata

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from game_downloads import DOWNLOADS  # noqa: E402


def check_expansion(path, services):
    with path.with_name("sources-v19.tsv").open(encoding="utf-8", newline="") as f:
        provenance = list(csv.DictReader(f, delimiter="\t"))
    new = {s["id"]: s for s in services if s["id"] >= 3001 and s["id"] not in DOWNLOADS}
    assert len(provenance) == len(new) >= 1000
    assert {int(row["id"]) for row in provenance} == new.keys()
    assert len({row["primary"] for row in provenance}) == len(provenance)
    # Extra guard against inflating coverage by splitting one site's
    # subdomains. This deliberately collapses all *.com.cn and *.co.uk too.
    def tail(host):
        return tuple(host.split(".")[-2:])
    old = {tail(r["domain"]) for s in services if s["id"] < 3001 for r in s["rules"]}
    old.update(tail(r["domain"]) for s in services if s["id"] in DOWNLOADS
               for r in s["rules"] if r["id"] < 300000)
    assert len({tail(row["primary"]) for row in provenance} - old) >= 1000
    assert len({unicodedata.normalize("NFKC", "".join(s["name"].split())).casefold()
                for s in services}) == len(services)
    parents = {p for p, _, _ in DOWNLOADS.values() if p}
    for row in provenance:
        s = new[int(row["id"])]
        assert row["name"] == s["name"] and row["category"] == s["category"] != "游戏下载"
        assert s["learnable"] == (s["id"] in parents)
        assert all(key.partition(":")[0] in {"dlc", "2fa", "clash", "cache", "top", "vendor"}
                   and key.partition(":")[2] for key in row["sources"].split(","))
        assert {(r["match"], r["evidence"], r["port"]) for r in s["rules"]
                if r["domain"] == row["primary"]} >= {("exact", "tls", 443), ("exact", "http", 80)}


def main() -> None:
    path = Path(__file__).parents[1] / "rules" / "services.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    services = data["services"]
    check_expansion(path, services)
    assert len({s["id"] for s in services}) == len(services)

    rule_ids = [r["id"] for s in services for r in s["rules"]]
    endpoint_ids = [e["id"] for e in data["endpoints"]]
    assert len(rule_ids) == len(set(rule_ids))
    assert len(endpoint_ids) == len(set(endpoint_ids))
    assert not set(rule_ids) & set(endpoint_ids)
    # The catalogue revision is independent of the FLR container format.
    header = struct.unpack_from("<4s15I", (path.parents[1] / "build" / "services.flr").read_bytes())
    assert header[:2] == (b"FLR1", 1)
    assert header[4:7] == (len(services), len(endpoint_ids), len(rule_ids))
    assert header[13] == data["version"]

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
    assert owners[("api100-eeft-gateway-quic-v6-lf.feishu.cn", "exact", "tls", 443)] == {1002}
    assert not any(key[0] in {"log.zijieapi.com", "tpstelemetry.tencent.com"} for key in owners)

    # WeChat uses explicit roots plus strict child-domain ownership. This must
    # never widen to the parent qq.com or a look-alike suffix.
    for host in ("weixin.qq.com", "wx.qq.com", "wechat.com"):
        assert owners[(host, "subdomains", "tls", 443)] == {1012}
        assert owners[(host, "subdomains", "http", 80)] == {1012}
    assert not any(key[0] == "tajs.qq.com" or key[0].endswith(".tajs.qq.com") for key in owners)
    assert owners[("oopz.cn", "subdomains", "tls", 443)] == {1127}
    assert owners[("oopz.cn", "subdomains", "http", 80)] == {1127}
    assert not any(key[0] in {"qq.com", "weixin.qq.com.invalid", "wx.qq.com.invalid"}
                   and key[1] == "subdomains" for key in owners)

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
