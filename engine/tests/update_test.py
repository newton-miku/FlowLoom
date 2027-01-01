#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Check that the v7 update adds exact HTTPS hosts to the published v6 image."""
import argparse
import hashlib
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine" / "tools"))
from update_rules import RULES, merge, read  # noqa: E402

V6_SHA256 = "0968aa40cef7083052b53430d73f6cf9b0f4d0d9ad1f468a2db9c8fbc5084b42"


def main():
    if not __debug__:
        raise SystemExit("update checks require Python assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stable", type=Path, help="compare against a staged release directory")
    args = parser.parse_args()
    base = read(RULES / "services.json")
    patch = read(RULES / "update.json")
    assert base["version"] == patch["base"] == 5
    assert patch["version"] == 7

    # Anchor the historical prefix to the signed release. This catches a
    # change in rule ownership, a reused ID or a dropped host from v6.
    previous = dict(patch, version=6, hosts=patch["hosts"][:109])
    old, old_image = merge(base, previous)
    assert hashlib.sha256(old_image).hexdigest() == V6_SHA256

    current, image = merge(base, patch)
    assert current["endpoints"] == old["endpoints"] == base["endpoints"]
    assert len(current["services"]) == len(old["services"]) == 131
    added = {}
    for before, after in zip(old["services"], current["services"]):
        prefix = len(before["rules"])
        assert dict(after, rules=after["rules"][:prefix]) == before
        for rule in after["rules"][prefix:]:
            assert (rule["match"], rule["evidence"], rule["port"]) == ("exact", "tls", 443)
            assert rule["id"] not in added
            added[rule["id"]] = (after["id"], rule["domain"])
    assert added == {row["id"]: (row["service"], row["domain"])
                     for row in patch["hosts"][109:]}
    assert len(added) == 95 and len({sid for sid, host in added.values()}) == 35
    assert set(added) == set(range(150110, 150205))
    assert [host for sid, host in added.values() if sid == 1027] == [
        "my.microsoftpersonalcontent.com"]
    header = struct.unpack_from("<4s15I", image)
    assert header[:2] == (b"FLR1", 1)
    assert header[4:7] == (131, 66, 843)
    assert header[13] == 7
    assert len(image) <= 1 << 20
    if args.stable:
        digest = hashlib.sha256(image).hexdigest()
        expected = (f"FLOWLOOM-FLR1 {header[13]} {len(image)} {header[4]} "
                    f"{header[5] + header[6]} {digest}\n").encode("ascii")
        assert (args.stable / "manifest").read_bytes() == expected, "stale manifest"
        assert (args.stable / f"{digest}.flr").read_bytes() == image, "FLR mismatch"
    print(f"v7 checks passed, v6 reproduced, {len(added)} new TLS hosts, {len(image)} bytes")


if __name__ == "__main__":
    main()
