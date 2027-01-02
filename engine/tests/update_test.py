#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Verify the retained v9 baseline, the v10 built-in image and the v11 TLS update."""
import argparse
import hashlib
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine" / "tools"))
from rulec import build  # noqa: E402
from update_rules import RULES, merge, read  # noqa: E402

V9_SHA256 = "c29e5be62fa1bf7353aef53243cbb0515cc3b3cad838f8b9f9e5f5e97948078c"
V10_SHA256 = "1028d1943b8e7a1b80addd3fbe9e0ba819cac4e39ebd136d87d8348971d95ca8"
V11_SHA256 = "52de69630fc2189147925746f008e9f75ed86f89d665dd01a1d2eff078a0001a"
NEW_SERVICES = set(range(1186, 1319))
NEW_RULES = set(range(150336, 150596))


def check_image(catalog, image, version, hosts, size, digest):
    assert catalog["version"] == version
    assert len(catalog["services"]) == 322 and len(catalog["endpoints"]) == 66
    assert sum(len(s["rules"]) for s in catalog["services"]) == hosts
    header = struct.unpack_from("<4s15I", image)
    assert header[:7] == (b"FLR1", 1, size, 4, 322, 66, hosts)
    assert header[13] == version
    assert len(image) == size <= 1 << 20
    assert hashlib.sha256(image).hexdigest() == digest, f"v{version} image changed"


def check_baseline(base):
    # Remove only this release's additions. The previous signed FLR must be
    # reproducible byte for byte, including all service metadata and endpoints.
    prior, additions = [], {}
    for service in base["services"]:
        sid = service["id"]
        retained = []
        for rule in service["rules"]:
            if rule["id"] in NEW_RULES:
                assert (rule["match"], rule["evidence"], rule["port"]) == ("exact", "tls", 443)
                additions[rule["id"]] = (sid, rule["domain"])
            else:
                retained.append(rule)
        if sid in NEW_SERVICES:
            assert not retained and len(service["rules"]) == 1 and not service["learnable"]
        else:
            prior.append(dict(service, rules=retained))
    assert len(additions) == 134
    assert {sid for sid, _ in additions.values()} == NEW_SERVICES | {1104}
    assert (1104, "www.yuanshen.com") in additions.values()
    old = build(dict(base, version=9, services=prior))
    assert hashlib.sha256(old).hexdigest() == V9_SHA256, "retained v9 catalogue changed"
    return additions


def check_rejected(base, patch, reason):
    try:
        merge(base, patch)
    except ValueError as exc:
        assert str(exc) == reason, exc
    else:
        raise AssertionError(f"update was accepted despite {reason}")


def main():
    if not __debug__:
        raise SystemExit("update checks require Python assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stable", type=Path, help="compare against a staged release directory")
    args = parser.parse_args()
    base = read(RULES / "services.json")
    patch = read(RULES / "update.json")
    assert patch["base"] == 10 and patch["version"] == 11
    builtin = build(base)
    check_image(base, builtin, 10, 1218, 96612, V10_SHA256)
    built_in_hosts = check_baseline(base)
    assert (RULES.parent / "build" / "services.flr").read_bytes() == builtin, "stale built-in FLR"

    # A v11 update must preserve the catalogue and every pre-existing clause.
    current, image = merge(base, patch)
    check_image(current, image, 11, 1344, 102204, V11_SHA256)
    assert current["endpoints"] == base["endpoints"]
    added = {}
    for before, after in zip(base["services"], current["services"]):
        prefix = len(before["rules"])
        assert dict(after, rules=after["rules"][:prefix]) == before
        for rule in after["rules"][prefix:]:
            assert (rule["match"], rule["evidence"], rule["port"]) == ("exact", "tls", 443)
            assert rule["id"] not in added
            added[rule["id"]] = (after["id"], rule["domain"])
    assert len(added) == len(patch["hosts"]) == 126
    assert added == {r["id"]: (r["service"], r["domain"]) for r in patch["hosts"]}
    assert len({sid for sid, _ in added.values()}) == 83
    assert set(added) | set(built_in_hosts) == NEW_RULES
    assert {host for sid, host in added.values() if sid == 1298} == {
        "nsh.gdl.netease.com", "nsh.gph.netease.com",
        "nshlite.gdl.netease.com", "nshlite.gph.netease.com"}
    assert not {"ld1.gdl.netease.com", "ld2.gdl.netease.com", "passportapi.115.com"}.intersection(
        host for _, host in [*built_in_hosts.values(), *added.values()])

    # A new exact host cannot take ownership from a different suffix owner.
    conflict = dict(patch["hosts"][0], service=1185, domain="test.child.weixin.qq.com")
    check_rejected(base, dict(patch, hosts=[conflict]), "host belongs to another service")
    check_rejected(base, dict(patch, base=9), "wrong base revision")
    check_rejected(base, dict(patch, version=10), "revision must increase")

    if args.stable:
        expected = f"FLOWLOOM-FLR1 11 102204 322 1410 {V11_SHA256}\n".encode("ascii")
        assert (args.stable / "manifest").read_bytes() == expected, "stale manifest"
        assert (args.stable / f"{V11_SHA256}.flr").read_bytes() == image, "FLR mismatch"
    print(f"v11 checks passed, v9 and v10 reproduced, {len(added)} new TLS hosts, {len(image)} bytes")


if __name__ == "__main__":
    main()
