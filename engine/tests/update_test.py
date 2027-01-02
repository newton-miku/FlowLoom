#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Reproduce v9 through v11 and verify the cumulative v12 TLS update."""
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
NEW_SERVICES = set(range(1186, 1319))
NEW_RULES = set(range(150336, 150596))
V12_RULES = set(range(160001, 160035)) - {160020}  # Unconfirmed Workspace TURN ownership.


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
    parser.add_argument("--previous-dir", type=Path, help="write the reproduced v11 files for replay")
    args = parser.parse_args()
    base = read(RULES / "services.json")
    patch = read(RULES / "update.json")
    assert patch["base"] == 10 and patch["version"] == 12
    builtin = build(base)
    check_image(base, builtin, 10, 1218, 96612, V10_SHA256)
    built_in_hosts = check_baseline(base)
    assert (RULES.parent / "build" / "services.flr").read_bytes() == builtin, "stale built-in FLR"

    # The cumulative file starts with the original v11 update, byte for byte
    # when compiled. No previous download is needed to update a v10 router.
    v11_hosts, v12_hosts = patch["hosts"][:126], patch["hosts"][126:]
    v11, previous = merge(base, dict(patch, version=11, hosts=v11_hosts))
    check_image(v11, previous, 11, 1344, 102204, V11_SHA256)
    added = check_additions(base, v11, v11_hosts)
    assert len(added) == 126
    assert len({sid for sid, _ in added.values()}) == 83
    assert set(added) | set(built_in_hosts) == NEW_RULES
    assert {host for sid, host in added.values() if sid == 1298} == {
        "nsh.gdl.netease.com", "nsh.gph.netease.com",
        "nshlite.gdl.netease.com", "nshlite.gph.netease.com"}
    current, image = merge(base, patch)
    check_image(current, image, 12, 1377, 103875, V12_SHA256)
    latest = check_additions(v11, current, v12_hosts)
    assert set(latest) == V12_RULES
    assert len({sid for sid, _ in latest.values()}) == 13
    assert merge(v11, dict(patch, base=11, hosts=v12_hosts)) == (current, image)
    assert not {"ld1.gdl.netease.com", "ld2.gdl.netease.com",
                "passportapi.115.com", "workspace.turns.goog"}.intersection(
        host for _, host in [*built_in_hosts.values(), *added.values(), *latest.values()])

    # A new exact host cannot take ownership from a different suffix owner.
    conflict = dict(patch["hosts"][0], service=1185, domain="test.child.weixin.qq.com")
    check_rejected(base, dict(patch, hosts=[conflict]), "host belongs to another service")
    check_rejected(base, dict(patch, base=9), "wrong base revision")
    check_rejected(base, dict(patch, version=10), "revision must increase")

    if args.stable:
        expected = f"FLOWLOOM-FLR1 12 103875 322 1443 {V12_SHA256}\n".encode("ascii")
        assert (args.stable / "manifest").read_bytes() == expected, "stale manifest"
        assert (args.stable / f"{V12_SHA256}.flr").read_bytes() == image, "FLR mismatch"
    if args.previous_dir:
        args.previous_dir.mkdir(parents=True, exist_ok=True)
        (args.previous_dir / "v11.flr").write_bytes(previous)
        (args.previous_dir / "v11.json").write_bytes(json.dumps(v11, ensure_ascii=False).encode())
    print(f"v12 checks passed, v9-v11 reproduced, {len(latest)} new TLS hosts, {len(image)} bytes")


if __name__ == "__main__":
    main()
