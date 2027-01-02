#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Reproduce v9 through v12 and verify the cumulative v13 TLS update."""
import argparse
import hashlib
import json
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
V12_SHA256 = "637030bfe23ef13e11da9afd5e44566f1e11ca16bc7de3f3ff2d65f060b44f92"
V13_SHA256 = "1fa6a810d648f3e5564d1a5f18f52e182968080ceb970eb2ec9d6eb153077161"
NEW_SERVICES = set(range(1186, 1319))
NEW_RULES = set(range(150336, 150596))
V12_RULES = set(range(160001, 160035)) - {160020}  # Unconfirmed Workspace TURN ownership.
V13_RULES = set(range(170001, 170019))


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
    v9 = dict(base, version=9, services=prior)
    old = build(v9)
    assert hashlib.sha256(old).hexdigest() == V9_SHA256, "retained v9 catalogue changed"
    return additions, v9, old


def check_rejected(base, patch, reason):
    try:
        merge(base, patch)
    except ValueError as exc:
        assert str(exc) == reason, exc
    else:
        raise AssertionError(f"update was accepted despite {reason}")


def check_additions(previous, current, hosts):
    """Preserve service order, metadata, endpoints and every earlier clause."""
    assert current["endpoints"] == previous["endpoints"]
    assert len(current["services"]) == len(previous["services"])
    added = {}
    for before, after in zip(previous["services"], current["services"]):
        prefix = len(before["rules"])
        assert dict(after, rules=after["rules"][:prefix]) == before
        for rule in after["rules"][prefix:]:
            assert (rule["match"], rule["evidence"], rule["port"]) == ("exact", "tls", 443)
            assert not after["learnable"] and rule["id"] not in added
            added[rule["id"]] = (after["id"], rule["domain"])
    assert len(added) == len(hosts)
    assert added == {r["id"]: (r["service"], r["domain"]) for r in hosts}
    return added


def main():
    if not __debug__:
        raise SystemExit("update checks require Python assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stable", type=Path, help="compare against a staged release directory")
    parser.add_argument("--previous-dir", type=Path, help="write v9, v11 and v12 files for replay")
    args = parser.parse_args()
    base = read(RULES / "services.json")
    patch = read(RULES / "update.json")
    assert patch["base"] == 10 and patch["version"] == 13
    builtin = build(base)
    check_image(base, builtin, 10, 1218, 96612, V10_SHA256)
    built_in_hosts, v9, image9 = check_baseline(base)
    assert (RULES.parent / "build" / "services.flr").read_bytes() == builtin, "stale built-in FLR"

    # The cumulative file starts with the original v11 update, byte for byte
    # when compiled. No previous download is needed to update a v10 router.
    hosts = patch["hosts"]
    v11_hosts, v12_hosts, v13_hosts = hosts[:126], hosts[126:159], hosts[159:]
    v11, image11 = merge(base, dict(patch, version=11, hosts=v11_hosts))
    check_image(v11, image11, 11, 1344, 102204, V11_SHA256)
    added = check_additions(base, v11, v11_hosts)
    assert len(added) == 126
    assert len({sid for sid, _ in added.values()}) == 83
    assert set(added) | set(built_in_hosts) == NEW_RULES
    assert {host for sid, host in added.values() if sid == 1298} == {
        "nsh.gdl.netease.com", "nsh.gph.netease.com",
        "nshlite.gdl.netease.com", "nshlite.gph.netease.com"}
    v12, image12 = merge(base, dict(patch, version=12, hosts=v11_hosts + v12_hosts))
    check_image(v12, image12, 12, 1377, 103875, V12_SHA256)
    added12 = check_additions(v11, v12, v12_hosts)
    assert set(added12) == V12_RULES
    assert len({sid for sid, _ in added12.values()}) == 13
    assert merge(v11, dict(patch, base=11, version=12, hosts=v12_hosts)) == (v12, image12)

    current, image = merge(base, patch)
    check_image(current, image, 13, 1395, 104697, V13_SHA256)
    latest = check_additions(v12, current, v13_hosts)
    assert set(latest) == V13_RULES
    assert {sid for sid, _ in latest.values()} == {1014, 1069, 1070, 1071, 1141, 1303}
    assert merge(v11, dict(patch, base=11, hosts=v12_hosts + v13_hosts)) == (current, image)
    assert merge(v12, dict(patch, base=12, hosts=v13_hosts)) == (current, image)
    # No v13 host was already covered by an older exact or suffix rule,
    # even one pointing to the same service. All eighteen add new matches.
    prior_rules = [rule for s in v12["services"] for rule in s["rules"]]
    for _, host in latest.values():
        assert not any(host == r["domain"] or
                       (r["match"] == "subdomains" and host.endswith("." + r["domain"]))
                       for r in prior_rules), host
    assert not {"ld1.gdl.netease.com", "ld2.gdl.netease.com",
                "passportapi.115.com", "workspace.turns.goog"}.intersection(
        host for _, host in [*built_in_hosts.values(), *added.values(),
                             *added12.values(), *latest.values()])

    # A new exact host cannot take ownership from a different suffix owner.
    conflict = dict(patch["hosts"][0], service=1185, domain="test.child.weixin.qq.com")
    check_rejected(base, dict(patch, hosts=[conflict]), "host belongs to another service")
    check_rejected(base, dict(patch, base=9), "wrong base revision")
    check_rejected(base, dict(patch, version=10), "revision must increase")

    if args.stable:
        expected = f"FLOWLOOM-FLR1 13 104697 322 1461 {V13_SHA256}\n".encode("ascii")
        assert (args.stable / "manifest").read_bytes() == expected, "stale manifest"
        assert (args.stable / f"{V13_SHA256}.flr").read_bytes() == image, "FLR mismatch"
    if args.previous_dir:
        args.previous_dir.mkdir(parents=True, exist_ok=True)
        for catalog, data in ((v9, image9), (v11, image11), (v12, image12)):
            path = args.previous_dir / f"v{catalog['version']}"
            path.with_suffix(".flr").write_bytes(data)
            path.with_suffix(".json").write_bytes(json.dumps(catalog, ensure_ascii=False).encode())
    print(f"v13 checks passed, v9-v12 reproduced, {len(latest)} new TLS hosts, {len(image)} bytes")


if __name__ == "__main__":
    main()
