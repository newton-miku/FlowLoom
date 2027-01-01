#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Check each public rule against the actual daemon, including the SDK binary."""
from collections import Counter
import ipaddress
import json
from pathlib import Path
import subprocess
import sys
import tempfile

from samples import client_hello, event

ROOT = Path(__file__).resolve().parents[2]


def domain_cases(services):
    # Exercise both exact ownership and strict label-bounded suffix ownership.
    # A child rule matches descendants, never the registered name itself or a
    # string that merely ends in the registered name.
    owners = {"exact": {}, "subdomains": {}}
    for service in services:
        for rule in service["rules"]:
            key = (rule["domain"], rule["evidence"], rule["port"])
            rules = owners[rule["match"]]
            assert key not in rules, ("duplicate or ambiguous ownership", key)
            rules[key] = service["id"]
    for service in services:
        for rule in service["rules"]:
            host = rule["domain"]
            port = rule["port"]
            if rule["match"] == "exact":
                children = {sid for (root, evidence, p), sid in owners["subdomains"].items()
                            if (evidence, p) == (rule["evidence"], port)
                            and (host == root or host.endswith("." + root))}
                assert not children or children == {service["id"]}, rule
                child_id = next(iter(children), 0)
                cases = ((host, service["id"]), ("fl-test." + host, child_id),
                         (host + ".invalid", 0))
            else:
                assert rule["match"] == "subdomains", rule
                root_id = owners["exact"].get((host, rule["evidence"], port), 0)
                assert root_id in (0, service["id"]), rule
                cases = ((host, root_id), ("fl-test." + host, service["id"]),
                         ("deep.fl-test." + host, service["id"]),
                         ("not" + host, 0), (host + ".invalid", 0),
                         ("fl-test." + host + ".invalid", 0))
            for name, sid in cases:
                if rule["evidence"] == "tls":
                    payload = client_hello(name)
                    evidence = "tls_sni"
                else:
                    assert rule["evidence"] == "http", rule
                    payload = f"GET / HTTP/1.1\r\nHost: {name}\r\n\r\n".encode("ascii")
                    evidence = "http_host"
                yield ("198.51.100.20", "tcp", port, payload, name, sid, evidence)


def no_sni_hello():
    hello = bytearray(client_hello("example.com")[:52])
    hello[3:5] = (len(hello) - 5).to_bytes(2, "big")
    hello[6:9] = (len(hello) - 9).to_bytes(3, "big")
    hello[50:52] = bytes(2)
    return bytes(hello)


def endpoint_cases(endpoints):
    for rule in endpoints:
        for port, sid in ((rule["port"], rule["service"]), (5353, 0)):
            yield (rule["address"], rule["protocol"], port, b"", "", sid,
                   "endpoint" if sid else "none")
        if rule["port"] == 853:
            assert rule["protocol"] == "tcp"
            addr = rule["address"]
            yield (addr, "udp", 853, b"", "", 0, "none")
            yield (addr, "tcp", 853, no_sni_hello(), "", rule["service"], "endpoint")
            other = "unlisted.example"
            yield (addr, "tcp", 853, client_hello(other), other, 0, "tls_sni")


def attribution_cases(version):
    # Independent expectations, deliberately sharing the same tuple. If the
    # catalogue assigns a host to the wrong owner, its own fixtures cannot tell.
    dst = "198.51.100.20"
    gateway = "api100-eeft-gateway-quic-v6-lf.feishu.cn"
    for host, sid in (
        ("api.github.com", 1001), ("www.doubao.com", 1003),
        (gateway, 1002), ("log.zijieapi.com", 0), ("settings-bd.feishu.cn", 1002),
        ("tpstelemetry.tencent.com", 0), ("derp10c.tailscale.com", 1005),
        ("raw.githubusercontent.com", 1001), ("unlisted.feishu.cn", 0),
        ("unlisted.doubao.com", 0), ("unlisted.tailscale.com", 0),
        ("pc-mon.zijieapi.com", 0), ("is.snssdk.com", 0), ("g.alicdn.com", 0),
        ("game.gtimg.cn", 0), ("cdn-launcher.qq.com", 0), ("webstatic.mihoyo.com", 0),
        ("connectivitycheck.gstatic.cn", 0), ("v10.events.data.microsoft.com", 0),
        ("v20.events.data.microsoft.com", 0), ("microsoftpersonalcontent.com", 0),
        ("other.microsoftpersonalcontent.com", 0), ("other.mail.qq.com", 0),
        ("other.weixin.qq.com.cn", 0), ("other.video.qq.com", 0),
    ):
        yield (dst, "tcp", 443, client_hello(host), host, sid, "tls_sni")
    # Each v7 service has an independent positive fixture. v8 adds the
    # separately reviewed HTTP/80 condition for the WeChat DNS host.
    for host, sid in (
        ("api-normal.doubao.com", 1003), ("ime.doubao.com", 1003),
        ("shurufa.doubao.com", 1003), ("dns.weixin.qq.com.cn", 1012),
        ("wx.mail.qq.com", 1064), ("my.microsoftpersonalcontent.com", 1027),
        ("item.taobao.com", 1010), ("detail.tmall.com", 1116),
        ("api.m.jd.com", 1011), ("pbaccess.video.qq.com", 1014),
        ("link.bilibili.com", 1015), ("st.music.163.com", 1018),
        ("acg.youku.com", 1070), ("mesh.if.iqiyi.com", 1069),
        ("play.douyu.com", 1071), ("api.slack.com", 1024),
        ("www.zoom.com", 1025), ("docs.pypi.org", 1032),
        ("config.figma.com", 1037), ("about.gitlab.com", 1042),
        ("status.bitbucket.org", 1043), ("table.dingtalk.com", 1046),
        ("passport.weibo.com", 1050), ("cdn.meeting.tencent.com", 1061),
        ("docs.gtimg.com", 1062), ("i2.y.qq.com", 1063),
        ("webapi.amap.com", 1044), ("api.aliyundrive.com", 1066),
        ("365.wps.cn", 1073), ("ainote.kdocs.cn", 1074),
        ("dnf.gamebbs.qq.com", 1101), ("repo.df.qq.com", 1103),
        ("home.console.aliyun.com", 1109), ("ark.volcengine.com", 1112),
        ("console.bce.baidu.com", 1113), ("vipmail.163.com", 1115),
        ("i.meituan.com", 1118),
    ):
        yield (dst, "tcp", 443, client_hello(host), host, sid if version >= 7 else 0, "tls_sni")
        yield (dst, "tcp", 853, client_hello(host), host, 0, "tls_sni")
        request = f"GET / HTTP/1.1\r\nHost: {host}\r\n\r\n".encode("ascii")
        http_sid = 1012 if version >= 8 and host == "dns.weixin.qq.com.cn" else 0
        yield (dst, "tcp", 80, request, host, http_sid, "http_host")
    # One independent ownership check per new service, plus high-value
    # functional hosts and negatives for sibling and shared infrastructure.
    reviewed_v8 = (
        ("registry.npmmirror.com", 1128), ("discovery-lookup.syncthing.net", 1129),
        ("discovery-announce-v4.syncthing.net", 1129),
        ("www.catalog.update.microsoft.com", 1130), ("mirrors.tuna.tsinghua.edu.cn", 1131),
        ("mirrors.ustc.edu.cn", 1132), ("www.kugou.com", 1133), ("www.kuwo.cn", 1134),
        ("www.ximalaya.com", 1135), ("music.douyin.com", 1136), ("www.qtfm.cn", 1137),
        ("www.mgtv.com", 1138), ("www.acfun.cn", 1139), ("www.ixigua.com", 1140),
        ("tv.cctv.com", 1141), ("www.yangshipin.cn", 1142), ("www.toutiao.com", 1143),
        ("www.douban.com", 1144), ("www.smzdm.com", 1145), ("www.goofish.com", 1146),
        ("www.vip.com", 1147), ("www.dianping.com", 1148), ("www.qunar.com", 1149),
        ("www.fliggy.com", 1150), ("www.mafengwo.cn", 1151), ("www.sf-express.com", 1152),
        ("www.zhipin.com", 1153), ("www.zhaopin.com", 1154), ("www.autohome.com.cn", 1155),
        ("www.qidian.com", 1156), ("fanqienovel.com", 1157), ("weread.qq.com", 1158),
        ("pan.quark.cn", 1159), ("cloud.189.cn", 1160), ("yun.139.com", 1161),
        ("gp.qq.com", 1162), ("cf.qq.com", 1163), ("jcc.qq.com", 1164),
        ("zzz.mihoyo.com", 1165), ("id5.163.com", 1166), ("yys.163.com", 1167),
        ("party.163.com", 1168), ("www.yjwujian.cn", 1169), ("www.taptap.cn", 1170),
        ("www.roblox.com", 1171), ("www.facebook.com", 1172), ("www.instagram.com", 1173),
        ("x.com", 1174), ("www.linkedin.com", 1175), ("www.snapchat.com", 1176),
        ("www.pinterest.com", 1177), ("vimeo.com", 1178), ("www.amazon.com", 1179),
        ("www.ebay.com", 1180), ("www.aliexpress.com", 1181), ("www.speedtest.net", 1182),
        ("www.deepl.com", 1183), ("array518.prod.do.dsp.mp.microsoft.com", 1184),
        ("down-tencent.huorong.cn", 1185), ("appcfg.v.qq.com", 1014),
        ("ctldl.windowsupdate.com", 0), ("other.syncthing.net", 0),
        ("other.npmmirror.com", 0), ("other.v.qq.com", 0), ("other.huorong.cn", 0),
        ("other.prod.do.dsp.mp.microsoft.com", 0), ("other.update.microsoft.com", 0),
        ("mobile.events.data.microsoft.com", 0), ("self.events.data.microsoft.com", 0),
        ("otheve.beacon.qq.com", 0), ("api.ad.xiaomi.com", 0),
        ("nie.res.netease.com", 0), ("ossweb-img.qq.com", 0), ("fastcdn.mihoyo.com", 0),
    )
    reviewed_v9 = (
        ("lf-flow-web-cdn.doubao.com", 1003), ("shop.battle.net", 1041),
        ("cdn.deepseek.com", 1053), ("tx.hls.huya.com", 1072), ("news.xbox.com", 1099),
        ("my.nintendo.com", 1100), ("lpl.qq.com", 1102), ("mc.163.com", 1106),
        ("valorantesports.com", 1108), ("docs.syncthing.net", 1129),
        ("mirrors4.tuna.tsinghua.edu.cn", 1131), ("m.kugou.com", 1133),
        ("m.kuwo.cn", 1134), ("m.ximalaya.com", 1135), ("lf-luna.qishui.com", 1136),
        ("m.qtfm.cn", 1137), ("player.mgtv.com", 1138), ("live.acfun.cn", 1139),
        ("news.cctv.com", 1141), ("sapi.yangshipin.cn", 1142), ("movie.douban.com", 1144),
        ("list.vip.com", 1147), ("app.zhipin.com", 1153), ("car.autohome.com.cn", 1155),
        ("cdn.weread.qq.com", 1158), ("cfhd.cf.qq.com", 1163), ("juequling.mihoyo.com", 1165),
        ("id5.res.netease.com", 1166), ("yys.res.netease.com", 1167),
        ("party.res.netease.com", 1168), ("m.yjwujian.cn", 1169), ("www.taptap.com", 1170),
        ("www.roblox.cn", 1171), ("www.linkedin.cn", 1175), ("bbs.huorong.cn", 1185),
    )
    for minimum, cases in ((8, reviewed_v8), (9, reviewed_v9)):
        for host, sid in cases:
            yield (dst, "tcp", 443, client_hello(host), host, sid if version >= minimum else 0, "tls_sni")
            yield (dst, "tcp", 853, client_hello(host), host, 0, "tls_sni")
            request = f"GET / HTTP/1.1\r\nHost: {host}\r\n\r\n".encode("ascii")
            http_sid = 1130 if version >= 8 and host == "ctldl.windowsupdate.com" else 0
            yield (dst, "tcp", 80, request, host, http_sid, "http_host")
    for host, sid in (
        ("file2.wx.qq.com", 1012), ("res.wx.qq.com", 1012), ("szextshort.weixin.qq.com", 1012),
        ("xtshort.weixin.qq.com", 1012), ("extshort.weixin.qq.com", 1012),
        ("login.weixin.qq.com", 1012), ("open.weixin.qq.com", 1012), ("cs.help.wechat.com", 1012),
        ("tajs.qq.com", 0), ("qr.tajs.qq.com", 0), ("im.qq.com", 1013), ("v.qq.com", 1014),
        ("other.qq.com", 0), ("notwx.qq.com", 0), ("login.weixin.qq.com.invalid", 0),
        ("tajs.qq.com.invalid", 0), ("qr.tajs.qq.com.invalid", 0),
        ("staticcdn.oopz.cn", 1127), ("not-oopz.cn", 0), ("oopz.cn.invalid", 0),
    ):
        yield (dst, "tcp", 443, client_hello(host), host, sid, "tls_sni")
        request = f"GET / HTTP/1.1\r\nHost: {host}\r\n\r\n".encode("ascii")
        yield (dst, "tcp", 80, request, host, sid, "http_host")
    for host, sid in (("dot.pub", 2001), ("dns.alidns.com", 2002), ("dns.google", 2003),
                      ("one.one.one.one", 2004), ("doh.pub", 0), ("oopz.cn", 0)):
        yield (dst, "tcp", 853, client_hello(host), host, sid, "tls_sni")
    for addr, sid in (("8.8.8.8", 2003), ("1.1.1.1", 2004), ("223.5.5.5", 2002),
                      ("119.29.29.29", 0), (dst, 0)):
        yield (addr, "tcp", 853, b"", "", sid, "endpoint" if sid else "none")
    # No inference from the DNS spelling, an adjacent port or a prior flow.
    yield (dst, "udp", 443, b"", "", 0, "none")
    yield (dst, "tcp", 853, client_hello(gateway), gateway, 0, "tls_sni")
    request = f"GET / HTTP/1.1\r\nHost: {gateway}\r\n\r\n".encode("ascii")
    yield (dst, "tcp", 80, request, gateway, 0, "http_host")


def replay_gaps(run, rules, work):
    # No capture requested. Counts should explain the misses without retaining
    # addresses, and an actual DNS endpoint should not add to the misses.
    events = []
    expected = Counter()
    for i, (proto, port, flags, gap) in enumerate([
        ("udp", 443, 0, "udp_443"), ("udp", 53, 0, "udp_53"), ("udp", 123, 0, "udp_other"),
        ("tcp", 22, 0, "tcp_other"), ("tcp", 443, 32, "midstream"),
        ("tcp", 443, 65, "seq_unverified"), ("tcp", 80, 0, "http_disabled"),
        ("tcp", 443, 1, "no_syn_ack"), ("tcp", 443, 3, "no_client_data"),
        ("tcp", 443, 3, "no_host"), ("udp", 443, 0, "udp_443"), ("udp", 53, 0, None)
    ], 1):
        key = dict(abi=1, client="192.0.2.10", dst="198.51.100.20" if gap else "119.29.29.29",
                   proto=proto, sport=53000, port=port, cookie=i, born=1000 + i)
        issued = int(gap == "no_host")
        if issued:
            # A complete HTTP request without a Host field is unavailable when
            # HTTP is disabled, so use a ClientHello with an empty extension list.
            hello = no_sni_hello()
            events.append(event(**key, event="fragment", ordinal=1, offset=0, fragment=hello.hex()))
        final = event(**key, event="final", issued=issued, flags=flags, up_bytes=1, down_bytes=2)
        meter = event(**key, event="meter", issued=issued, flags=flags, up_bytes=3, down_bytes=8)
        # Repeated finals, equal meters and a counter regression must never
        # inflate either level of the anonymous diagnostics.
        late = event(**key, event="meter", issued=issued, flags=flags, up_bytes=2, down_bytes=80)
        events.extend([final, final, meter, meter, late])
        if gap:
            expected[gap] += 1
    with tempfile.TemporaryDirectory(dir=work, prefix="fl-gaps-") as tmp:
        state = Path(tmp) / "state"
        run("--input", "-", "--state-dir", state, "--rules", rules, "--profile", "tiny",
            input="\n".join(events) + "\n")
        status = json.loads((state / "status.json").read_bytes())
        assert {g["reason"]: g["flows"] for g in status["gaps"]} == expected, status
        assert {r["reason"]: r["flows"] for r in status["reasons"]} == {
            "no_endpoint_rule": 5, "no_evidence": 6}, status
        assert status["stats"]["known"] == 1 and status["stats"]["unknown"] == 11, status
        assert status["stats"]["rejected"] == 12, status
        endpoint = {"udp_443", "udp_53", "udp_other", "tcp_other"}
        for field, rate in [("up_bytes", 3), ("down_bytes", 8)]:
            assert status["stats"]["unknown_" + field] == str(11 * rate), status
            for row in status["gaps"] + status["reasons"]:
                assert row[field] == str(row["flows"] * rate), row
            for reason in status["reasons"]:
                children = [g for g in status["gaps"]
                            if (g["reason"] in endpoint) == (reason["reason"] == "no_endpoint_rule")]
                assert sum(int(g[field]) for g in children) == int(reason[field]), reason
        assert json.loads((state / "records.json").read_bytes())["rows"] == []
        assert "192.0.2.10" not in json.dumps(status)
    print("Aggregate gap diagnostics passed with details disabled")


def replay_catalog(run, rules, source=ROOT / "engine/rules/services.json"):
    if not __debug__:
        raise SystemExit("catalogue checks require Python assertions")
    data = json.loads(Path(source).read_bytes())
    names = {s["id"]: s["name"] for s in data["services"]}
    names[0] = ""
    cases = (list(attribution_cases(data["version"])) + list(domain_cases(data["services"])) +
             list(endpoint_cases(data["endpoints"])))
    totals = Counter()
    work = ROOT / ".local" if sys.platform == "win32" else None
    if work is not None:
        work.mkdir(exist_ok=True)
    replay_gaps(run, rules, work)
    # Use one source port for every domain and deliberately reuse tuples
    # across unrelated applications. Only the connection generation changes.
    # Stay below the 256-row detail ring so every result can be inspected.
    for base in range(0, len(cases), 200):
        batch = cases[base:base + 200]
        events, expected = [], []
        for generation, (dst, proto, port, payload, host, sid, evidence) in enumerate(batch, 1):
            client = "2001:db8::10" if ":" in dst else "192.0.2.10"
            key = dict(abi=1, client=client, dst=dst, proto=proto, sport=53000,
                       port=port, cookie=generation, born=1000 + generation)
            if payload:
                events.append(event(**key, event="fragment", ordinal=1, offset=0,
                                    fragment=payload.hex()))
            events.append(event(**key, event="final", issued=int(bool(payload)),
                                flags=3 if payload else 0, up_bytes=generation, down_bytes=42))
            reason = "none" if sid else ("no_rule" if host else "no_endpoint_rule")
            expected.append((host, ipaddress.ip_address(dst), proto, port, sid, names[sid],
                             reason, evidence, str(generation)))
            totals[evidence if sid else "unknown"] += 1
        with tempfile.TemporaryDirectory(dir=work, prefix="fl-catalog-") as tmp:
            state = Path(tmp) / "state"
            run("--input", "-", "--state-dir", state, "--rules", rules, "--http",
                "--detail-seconds", "60", "--profile", "tiny", input="\n".join(events) + "\n")
            status = json.loads((state / "status.json").read_bytes())
            assert status["rules"] == {"version": data["version"], "generation": 1, "reload_error": "",
                                       "count": sum(len(s["rules"]) for s in data["services"]) +
                                                len(data["endpoints"])}
            stats = status["stats"]
            gaps = sum(g["flows"] for g in status["gaps"])
            assert gaps == sum(r["flows"] for r in status["reasons"]
                               if r["reason"] in {"no_endpoint_rule", "no_evidence"})
            records = json.loads((state / "records.json").read_bytes())
            assert stats["flows"] == len(batch) and len(records["rows"]) == len(batch), stats
            assert not (stats["rejected"] or stats["orphaned"] or records["evicted"]), stats
            for want, row in zip(expected, reversed(records["rows"])):
                got = (row["host"], ipaddress.ip_address(row["dst"]), row["proto"], row["port"],
                       row["id"], row["name"], row["reason"], row["evidence"], row["up_bytes"])
                assert want == got, (want, got)
    print(f"Catalogue replay: {len(cases)} cases with per-flow checks {dict(totals)}")


if __name__ == "__main__":
    daemon = Path(sys.argv[1]).resolve()

    def native(*args, **opts):
        return subprocess.run([daemon, *args], text=True, check=True, timeout=30, **opts)

    if len(sys.argv) == 4:
        replay_catalog(native, Path(sys.argv[2]).resolve(), Path(sys.argv[3]).resolve())
    elif len(sys.argv) == 2:
        replay_catalog(native, ROOT / "engine/build/services.flr")
    else:
        raise SystemExit("usage: catalog_replay.py DAEMON [IMAGE.flr SOURCE.json]")
