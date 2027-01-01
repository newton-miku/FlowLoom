#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Check that the v9 update adds exact HTTPS hosts to the built-in v8 image."""
import argparse
import hashlib
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine" / "tools"))
from rulec import build  # noqa: E402
from update_rules import RULES, merge, read  # noqa: E402

V8_SHA256 = "54f3266d8e5ae3c302fef77963dda71f79c4151dc1582e114d54bc0341d45c30"
V9_SHA256 = "c29e5be62fa1bf7353aef53243cbb0515cc3b3cad838f8b9f9e5f5e97948078c"


def check_image(catalog, image, version, hosts, size, digest):
    assert catalog["version"] == version
    assert len(catalog["services"]) == 189 and len(catalog["endpoints"]) == 66
    assert sum(len(s["rules"]) for s in catalog["services"]) == hosts
    header = struct.unpack_from("<4s15I", image)
    assert header[:7] == (b"FLR1", 1, size, 4, 189, 66, hosts)
    assert header[13] == version
    assert len(image) == size <= 1 << 20
    assert hashlib.sha256(image).hexdigest() == digest, f"v{version} image changed"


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
    assert patch["base"] == 8 and patch["version"] == 9
    builtin = build(base)
    check_image(base, builtin, 8, 953, 62934, V8_SHA256)
    assert (RULES.parent / "build" / "services.flr").read_bytes() == builtin, "stale built-in FLR"

    # A v9 update must preserve the catalogue and every pre-existing clause.
    current, image = merge(base, patch)
    check_image(current, image, 9, 1084, 77014, V9_SHA256)
    assert current["endpoints"] == base["endpoints"]
    added = {}
    for before, after in zip(base["services"], current["services"]):
        prefix = len(before["rules"])
        assert dict(after, rules=after["rules"][:prefix]) == before
        for rule in after["rules"][prefix:]:
            assert (rule["match"], rule["evidence"], rule["port"]) == ("exact", "tls", 443)
            assert rule["id"] not in added
            added[rule["id"]] = (after["id"], rule["domain"])
    assert len(added) == len(patch["hosts"]) == 131
    assert added == {r["id"]: (r["service"], r["domain"]) for r in patch["hosts"]}
    assert len({sid for sid, _ in added.values()}) == 35
    assert set(added) == set(range(150205, 150336))
    assert {host for sid, host in added.values() if sid == 1185} == {
        "bbs.huorong.cn", "cdn-www.huorong.cn"}

    # A new exact host cannot take ownership from a different suffix owner.
    conflict = dict(patch["hosts"][0], service=1185, domain="test.child.weixin.qq.com")
    check_rejected(base, dict(patch, hosts=[conflict]), "host belongs to another service")
    check_rejected(base, dict(patch, base=5), "wrong base revision")
    check_rejected(base, dict(patch, version=8), "revision must increase")

    if args.stable:
        expected = f"FLOWLOOM-FLR1 9 77014 189 1150 {V9_SHA256}\n".encode("ascii")
        assert (args.stable / "manifest").read_bytes() == expected, "stale manifest"
        assert (args.stable / f"{V9_SHA256}.flr").read_bytes() == image, "FLR mismatch"
    print(f"v9 checks passed, v8 reproduced, {len(added)} new TLS hosts, {len(image)} bytes")


if __name__ == "__main__":
    main()
