#!/usr/bin/env python3
"""Structural and conservative ownership checks for the public catalogue."""
import collections
import json
from pathlib import Path
import struct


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
    assert owners[("tajs.qq.com", "exact", "tls", 443)] == {1012}
    assert owners[("tajs.qq.com", "exact", "http", 80)] == {1012}
    assert owners[("tajs.qq.com", "subdomains", "tls", 443)] == {1012}
    assert owners[("tajs.qq.com", "subdomains", "http", 80)] == {1012}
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
