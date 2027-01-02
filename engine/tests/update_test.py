#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Rebuild every catalogue generation and check both signed release channels."""
import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine" / "tools"))
from game_downloads import DOWNLOADS  # noqa: E402
from rulec import build  # noqa: E402
from update_rules import RULES, merge, read  # noqa: E402

V9_SHA256 = "c29e5be62fa1bf7353aef53243cbb0515cc3b3cad838f8b9f9e5f5e97948078c"
V10_SHA256 = "1028d1943b8e7a1b80addd3fbe9e0ba819cac4e39ebd136d87d8348971d95ca8"
V11_SHA256 = "52de69630fc2189147925746f008e9f75ed86f89d665dd01a1d2eff078a0001a"
V12_SHA256 = "637030bfe23ef13e11da9afd5e44566f1e11ca16bc7de3f3ff2d65f060b44f92"
V13_SHA256 = "1fa6a810d648f3e5564d1a5f18f52e182968080ceb970eb2ec9d6eb153077161"
V14_SHA256 = "d51e3b921f3133a399e42dbdf03d17f5552911a74762f94a4f138764b4eb1b08"
V15_SHA256 = "a8b0ac4ecbd28beb59abad28f803be850207c79958e04e4f790bc4b871e79c46"
V16_SHA256 = "7b2f27bbb1eb0f017a86159e9ac868a099d272aa19506d9856a4385710e4ac52"
V17_SHA256 = "b21dc27af11818045b062d4bdf7318842bbbb1fd7438f741258886cf878463f6"
V18_SHA256 = "c4dc77e57d18a18d4cca5141cde70e46ae6e2c642f11527ca7c837b7a98ecf1a"
V19_SHA256 = "bce8af0c7cc0d012a9e4cfa6407f625f40f8b58922e6d2e6390b5839ec91ef33"
V20_SHA256 = "e20c202934849c6a9572e38ed0fe3b9b9ddba5fabff7f668fab71a06b632c375"
V17_ADDRESSES = {
    2002: ("223.5.5.5", "223.6.6.6", "2400:3200::1", "2400:3200:baba::1"),
    2003: ("8.8.8.8", "8.8.4.4", "2001:4860:4860::8888", "2001:4860:4860::8844"),
}
NEW_SERVICES = set(range(1186, 1319))
NEW_RULES = set(range(150336, 150596))
V12_RULES = set(range(160001, 160035)) - {160020}  # Unconfirmed Workspace TURN ownership.
V13_RULES = set(range(170001, 170019))


def check_image(catalog, image, version, hosts, size, digest, endpoints=66):
    assert catalog["version"] == version
    count = 1727 if version >= 19 else 323 if version >= 14 else 322
    assert len(catalog["services"]) == count and len(catalog["endpoints"]) == endpoints
    assert sum(len(s["rules"]) for s in catalog["services"]) == hosts
    header = struct.unpack_from("<4s15I", image)
    assert header[:7] == (b"FLR1", 1, size, 4, count, endpoints, hosts)
    assert header[13] == version
    assert len(image) == size <= 1 << 20
    assert hashlib.sha256(image).hexdigest() == digest, f"v{version} image changed"


def split_v19(base, update):
    """Return moved legacy rules to the parent before replaying historical patches."""
    additions = {r["id"] for r in update["hosts"] + update["endpoints"]}
    parents = {parent for parent, _, _ in DOWNLOADS.values() if parent}
    old = {s["id"]: dict(s, rules=[]) for s in base["services"] if s["id"] < 3001}
    for s in base["services"]:
        sid = s["id"]
        owner = DOWNLOADS[sid][0] if sid in DOWNLOADS else sid
        if owner in old:
            old[owner]["rules"].extend(r for r in s["rules"] if r["id"] not in additions and r["id"] < 600000)
    for sid in parents & old.keys():
        old[sid]["learnable"] = sid in (1039, 1040, 1041)
        old[sid]["rules"].sort(key=lambda r: r["id"])
    return dict(base, version=14,
                services=list(old.values()),
                endpoints=[r for r in base["endpoints"] if r["id"] not in additions])


def split_v14(base):
    """Extract the v10 base and cumulative v13 patch without duplicating JSON."""
    services, hosts = [], []
    for service in base["services"]:
        sid = service["id"]
        if sid == 2100:
            continue
        rules = []
        for i, rule in enumerate(service["rules"]):
            rid = rule["id"]
            if rid in range(180001, 180075):
                continue
            # v10 introduced each new service with one exact host. Its
            # secondary names arrived in v11. v12/v13 use separate ID ranges.
            if (sid in NEW_SERVICES and i > 0) or rid in V12_RULES or rid in V13_RULES:
                hosts.append(dict(id=rid, service=sid, domain=rule["domain"]))
            else:
                rules.append(rule)
        services.append(dict(service, rules=rules))
    return (dict(base, version=10, services=services),
            dict(base=10, version=13, hosts=sorted(hosts, key=lambda r: r["id"])))


def check_mirrors(previous, current, version, counts):
    """Pin owners and protocol pairs independently of the binary hashes."""
    assert current["endpoints"] == previous["endpoints"]
    assert [s["id"] for s in current["services"]] == (
        [s["id"] for s in previous["services"]] + ([2100] if version == 14 else []))
    before = {s["id"]: s for s in previous["services"]}
    added = set()
    for service in current["services"]:
        sid = service["id"]
        old = before.get(sid)
        if old:
            n = len(old["rules"])
            assert dict(service, rules=service["rules"][:n]) == old
        else:
            n = 0
            assert sid == 2100 and service["name"] == "教育网开源镜像站"
            assert service["category"] == "开发者"
        if sid not in counts:
            assert service == old
            continue
        assert not service["learnable"]
        new = service["rules"][n:]
        added.update(r["id"] for r in new)
        names = set()
        for rule in service["rules"]:
            assert rule["domain"].endswith(".edu.cn")
            assert rule["match"] == "exact"
            names.add(rule["domain"])
        assert len(names) == counts[sid]
        assert {(r["domain"], r["evidence"], r["port"]) for r in service["rules"]} == {
            (host, ev, port) for host in names for ev, port in (("tls", 443), ("http", 80))}
    ranges = {14: range(180001, 180075), 15: range(190001, 190041), 16: range(200001, 200005)}
    assert added == set(ranges[version])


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


def check_dns_endpoints(v16, v17, image17, endpoints):
    pairs = [(sid, ip) for sid, group in V17_ADDRESSES.items() for ip in group]
    expected = [dict(id=210001 + i, address=ip, protocol="tcp", port=443, service=sid)
                for i, (sid, ip) in enumerate(pairs)]
    assert endpoints == expected
    assert v17 == dict(v16, version=17, endpoints=v16["endpoints"] + expected)
    for service in v17["services"]:
        if service["id"] in V17_ADDRESSES:
            assert service["category"] == "DNS" and not service["learnable"]
    patch = dict(base=16, version=17, hosts=[], endpoints=endpoints)
    assert merge(v16, patch) == (v17, image17)
    assert merge(v16, dict(patch, endpoints=endpoints[::-1]))[1] == image17
    check_rejected(v16, dict(patch, endpoints=[]), "empty update")
    check_rejected(v16, dict(patch, endpoints={}), "expected update arrays")
    first = expected[0]
    wrong = "unreviewed DNS address or service"
    for change in ({"learnable": True}, {"category": "Web"}):
        altered = [dict(s, **change) if s["id"] == 2002 else s for s in v16["services"]]
        check_rejected(dict(v16, services=altered), patch, wrong)
    swapped = [dict(e, address="223.5.5.6") if e["id"] == 200209 else e for e in v16["endpoints"]]
    check_rejected(dict(v16, endpoints=swapped), patch, wrong)
    check_rejected(dict(v16, endpoints=swapped),
                   dict(patch, endpoints=[dict(first, address="223.5.5.6")]), wrong)
    for rows, reason in (
            ([dict(first, address="223.5.5.6")], wrong),
            ([dict(first, address="223.5.5.5/32")], wrong),
            ([dict(first, address="2400:3200::1%eth0")], wrong),
            ([dict(first, address="2400:3200:BABA::1")], wrong),
            ([dict(first, address="119.29.29.29", service=2001)], wrong),
            ([dict(first, address="1.1.1.1", service=2004)], wrong),
            ([dict(first, service=2003)], wrong),
            ([dict(first, service=2100)], wrong),
            ([dict(first, evidence="doh")], "expected exactly these fields: id address protocol port service"),
            ([dict(first, protocol="udp")], "expected a TCP/443 endpoint"),
            ([dict(first, port=8443)], "expected a TCP/443 endpoint"),
            ([dict(first, port=443.0)], "invalid port"),
            ([dict(first, id=200001)], "duplicate rule ID"),
            ([dict(first, id=200209)], "duplicate rule ID"),
            ([first, dict(first, id=210009)], "ambiguous or duplicate endpoint")):
        check_rejected(v16, dict(patch, endpoints=rows), reason)


def check_downloads(v17, v18, image18, hosts):
    assert v18["endpoints"] == v17["endpoints"]
    assert len(v18["services"]) == len(v17["services"])
    assert len({r["domain"] for s in v18["services"] for r in s["rules"]}) == 1216
    counts, ids = {}, set()
    for before, after in zip(v17["services"], v18["services"]):
        start = len(before["rules"])
        assert dict(after, rules=after["rules"][:start]) == before
        new = after["rules"][start:]
        if not new:
            continue
        assert after["category"] == "游戏"
        counts[after["id"]] = len(new)
        ids.update(r["id"] for r in new)
        pairs = {(r["domain"], r["match"]) for r in new}
        assert len(pairs) * 2 == len(new)
        assert {(r["domain"], r["match"], r["evidence"], r["port"]) for r in new} == {
            (host, match, ev, port) for host, match in pairs for ev, port in (("tls", 443), ("http", 80))}
    assert ids == set(range(220001, 220181))
    assert counts == {1039: 84, 1040: 22, 1041: 18, 1098: 6, 1099: 14, 1100: 18,
                      1102: 2, 1106: 6, 1256: 4, 1266: 2, 1272: 2, 1278: 2}
    assert sum(r.get("match") == "subdomains" for r in hosts) == 36
    patch = dict(base=17, version=18, hosts=hosts)
    assert merge(v17, patch) == (v18, image18)
    assert merge(v17, dict(patch, hosts=hosts[::-1]))[1] == image18

    suffix = dict(id=220001, service=1039, domain="steamcontent.com", match="subdomains")
    child = dict(id=220002, service=1040, domain="edge.steamcontent.com", evidence="http")
    other = "host belongs to another service"
    unreviewed = "unreviewed suffix or service"
    for rows, reason in (
            ([suffix, child], other), ([child, suffix], other),
            ([suffix, dict(child, domain=suffix["domain"])], other),
            ([dict(suffix, domain="akamaihd.net")], unreviewed),
            ([dict(suffix, domain="clngaa.com")], unreviewed),
            ([dict(suffix, domain="dl.steam.clngaa.com")], unreviewed),
            ([dict(suffix, service=1040)], unreviewed),
            ([suffix, dict(suffix, id=220003)], "non-canonical or duplicate host"),
            ([dict(suffix, match="keyword")], "invalid update match"),
            ([dict(suffix, evidence="udp")], "invalid update evidence"),
            ([dict(suffix, domain="*.steamcontent.com")], "invalid host or label")):
        check_rejected(v17, dict(patch, hosts=rows), reason)
    # A later delegation must respect previously installed children as well.
    prior, _ = merge(v17, dict(patch, hosts=[child]))
    check_rejected(prior, dict(base=18, version=19, hosts=[suffix]), other)
    prior, _ = merge(v17, dict(patch, hosts=[suffix]))
    check_rejected(prior, dict(base=18, version=19, hosts=[child]), other)
    merge(v17, dict(patch, hosts=[suffix, dict(child, domain="notsteamcontent.com")]))


def main():
    if not __debug__:
        raise SystemExit("update checks require Python assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stable", type=Path, help="compare against a staged release directory")
    parser.add_argument("--previous-dir", type=Path, help="write v9 through v19 files for replay")
    args = parser.parse_args()
    v19 = read(RULES / "services.json")
    image19 = build(v19)
    check_image(v19, image19, 19, 7886, 488513, V19_SHA256, endpoints=74)
    v20, image20 = merge(v19, read(RULES / "update.json"))
    check_image(v20, image20, 20, 9905, 640002, V20_SHA256, endpoints=74)
    update = read(RULES / "update-v18.json")
    v14 = split_v19(v19, update)
    assert update["base"] == 14 and update["version"] == 18
    image14 = build(v14)
    check_image(v14, image14, 14, 1469, 107071, V14_SHA256)
    base, patch = split_v14(v14)
    assert patch["base"] == 10 and patch["version"] == 13
    builtin = build(base)
    check_image(base, builtin, 10, 1218, 96612, V10_SHA256)
    built_in_hosts, v9, image9 = check_baseline(base)
    assert (RULES.parent / "build" / "services.flr").read_bytes() == image19, "stale built-in FLR"

    # The reconstructed historical patch starts with the v11 update.
    # Compile each revision and compare it with its published digest.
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

    check_mirrors(current, v14, 14, {1131: 3, 1132: 1, 2100: 35})
    # Clients download a complete image. Building v16 directly from the
    # built-in catalogue must give the same bytes as upgrading v15.
    mirror_hosts, downloads = update["hosts"][:44], update["hosts"][44:]
    previous_hosts, new_hosts = mirror_hosts[:40], mirror_hosts[40:]
    mirrors = dict(base=14, version=16, hosts=mirror_hosts)
    v15, image15 = merge(v14, dict(mirrors, version=15, hosts=previous_hosts))
    check_image(v15, image15, 15, 1509, 108404, V15_SHA256)
    check_mirrors(v14, v15, 15, {1131: 6, 1132: 7, 2100: 46})
    assert new_hosts == [
        dict(id=200001, service=2100, domain="mirrors.dgut.edu.cn"),
        dict(id=200002, service=2100, domain="mirrors.dgut.edu.cn", evidence="http"),
        dict(id=200003, service=2100, domain="mirrors.scau.edu.cn"),
        dict(id=200004, service=2100, domain="mirrors.scau.edu.cn", evidence="http"),
    ]
    v16, image16 = merge(v14, mirrors)
    check_image(v16, image16, 16, 1513, 108530, V16_SHA256)
    check_mirrors(v15, v16, 16, {1131: 6, 1132: 7, 2100: 48})
    assert merge(v15, dict(mirrors, base=15, hosts=new_hosts)) == (v16, image16)
    dns = dict(update, version=17, hosts=mirror_hosts)
    v17, image17 = merge(v14, dns)
    check_image(v17, image17, 17, 1513, 108786, V17_SHA256, endpoints=74)
    assert merge(v15, dict(dns, base=15, hosts=new_hosts)) == (v17, image17)
    check_dns_endpoints(v16, v17, image17, update["endpoints"])
    v18, image18 = merge(v14, update)
    # No legacy evidence or rule IDs lost in a change of attribution.
    retained = {r["id"]: (s["id"], r) for s in v19["services"] for r in s["rules"]}
    for before, after in zip(v18["services"], v19["services"]):
        assert all(before[k] == after[k] for k in ("id", "name", "category"))
        for r in before["rules"]:
            owner, row = retained[r["id"]]
            assert r == row and (owner == before["id"] or DOWNLOADS[owner][0] == before["id"])
    assert v18["endpoints"] == v19["endpoints"] == v20["endpoints"]
    check_image(v18, image18, 18, 1693, 114288, V18_SHA256, endpoints=74)
    assert merge(v15, dict(update, base=15, hosts=new_hosts + downloads)) == (v18, image18)
    assert merge(v16, dict(update, base=16, hosts=downloads)) == (v18, image18)
    check_downloads(v17, v18, image18, downloads)
    check_rejected(v17, update, "wrong base revision")
    check_rejected(v16, update, "wrong base revision")
    check_rejected(v15, update, "wrong base revision")
    check_rejected(current, update, "wrong base revision")
    check_rejected(v14, patch, "wrong base revision")
    tls, http = update["hosts"][:2]
    assert (merge(v14, dict(update, hosts=[http, tls]))[1] ==
            merge(v14, dict(update, hosts=[tls, http]))[1])
    for rows, reason in (
            ([http, http], "non-canonical or duplicate host"),
            ([tls, dict(tls, evidence="tls")], "non-canonical or duplicate host"),
            ([dict(http, domain="Mirrors.USTC.edu.cn")], "non-canonical or duplicate host"),
            ([dict(http, evidence="udp")], "invalid update evidence"),
            ([dict(http, port=443)], "expected exactly these fields: id service domain evidence"),
            ([tls, dict(http, service=2100)], "host belongs to another service"),
            ([dict(http, domain="foo.weixin.qq.com")], "host belongs to another service"),
            ([dict(http, domain="www.soulapp.cn")], "host belongs to another service")):
        check_rejected(v14, dict(update, hosts=rows), reason)
    if args.stable:
        expected = f"FLOWLOOM-FLR1 20 640002 1727 9979 {V20_SHA256}\n".encode("ascii")
        assert (args.stable / "manifest").read_bytes() == expected, "stale manifest"
        assert (args.stable / f"{V20_SHA256}.flr").read_bytes() == image20
        previous = ROOT / "rulesets/stable"
        expected = f"FLOWLOOM-FLR1 18 114288 323 1767 {V18_SHA256}\n".encode("ascii")
        assert (previous / "manifest").read_bytes() == expected, "legacy manifest"
        for digest, data in ((V15_SHA256, image15), (V16_SHA256, image16),
                             (V17_SHA256, image17), (V18_SHA256, image18)):
            assert (previous / f"{digest}.flr").read_bytes() == data, f"FLR mismatch: {digest}"
    if args.previous_dir:
        args.previous_dir.mkdir(parents=True, exist_ok=True)
        for catalog, data in ((v9, image9), (base, builtin), (v11, image11),
                              (v12, image12), (current, image), (v14, image14),
                              (v15, image15), (v16, image16), (v17, image17),
                              (v18, image18), (v19, image19)):
            path = args.previous_dir / f"v{catalog['version']}"
            path.with_suffix(".flr").write_bytes(data)
            path.with_suffix(".json").write_bytes(json.dumps(catalog, ensure_ascii=False).encode())
    print(f"v9-v19 reproduced, v20 verified, {len(v19['services']) - len(v18['services']) - len(DOWNLOADS)} "
          f"new services and {len(DOWNLOADS)} download entries, {len(image20)} bytes")


if __name__ == "__main__":
    main()
