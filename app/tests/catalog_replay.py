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
                # An exact download exception never delegates its descendants.
                assert len(children) <= 1, rule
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
        if rule["protocol"] == "tcp" and rule["port"] in (443, 853):
            addr, port = rule["address"], rule["port"]
            yield (addr, "udp", port, b"", "", 0, "none")
            yield (addr, "tcp", port, no_sni_hello(), "", rule["service"], "endpoint")
            other = "unlisted.example"
            yield (addr, "tcp", port, client_hello(other), other, 0, "tls_sni")


# Independent expectations for old names that changed owner in v19.
TRANSFER_OWNERS = {
    host: owner for owner, names in (
        (5001, """dl.steam.clngaa.com dl.steam.ksyna.com st.dl.bscstorage.net st.dl.eccdnx.com
                  st.dl.pinyuncloud.com steampipe.steamcontent.tnkjmec.com cdn-ali.content.steamchina.com
                  cdn-qc.content.steamchina.com cdn-ws.content.steamchina.com steamcontent.com
                  steampipe.akamaized.net xz.pphimalayanrt.com client-update.queniuqe.com
                  cache1-syd1.steamcontent.com alibaba.cdn.steampipe.steamcontent.com
                  client-download.steampowered.com"""),
        (5003, "download.epicgames.com epicgames-download1.akamaized.net"),
        (5004, "us.cdn.blizzard.com"), (5007, "gs2.ww.prod.dl.playstation.net"),
        (5008, "assets1.xboxlive.com xvcf2.xboxlive.com"), (5009, "atum.hac.lp1.d4c.nintendo.net"),
        (5010, "resources.download.minecraft.net piston-data.mojang.com libraries.minecraft.net"),
        (5016, "valorant.secure.dyn.riotcdn.net"), (5018, "patchcdn.pathofexile.com"),
        (5019, "patch-dl.ffxiv.com"), (5020, "d90.gdl.netease.com"), (5021, "ma79.gdl.netease.com"),
        (5022, "xyq.gdl.netease.com"), (5023, "nsh.gdl.netease.com nshlite.gdl.netease.com"),
        (5024, "qnupdate.gdl.netease.com"),
    ) for host in names.split()
}


def game_download_cases(version):
    # Pin all 23 Steam entries in Game_dl.list independently of the importer.
    # The shared tuple also checks that an earlier hit cannot label a different
    # tenant, a keyword lookalike or traffic with no hostname.
    steam = (
        "dl.steam.clngaa.com", "dl.steam.ksyna.com", "st.dl.bscstorage.net",
        "st.dl.eccdnx.com", "st.dl.pinyuncloud.com", "steampipe.steamcontent.tnkjmec.com",
        "cdn-ali.content.steamchina.com", "cdn-qc.content.steamchina.com",
        "cdn-ws.content.steamchina.com", "csgo.wmsj.cn", "dota2.wmsj.cn",
        "wmsjsteam.com", "steampowered.com.8686c.com", "steamstatic.com.8686c.com",
        "steamcontent.com", "steambroadcast.akamaized.net", "steamcdn-a.akamaihd.net",
        "steamcommunity-a.akamaihd.net", "steampipe.akamaized.net", "steamstore-a.akamaihd.net",
        "steamusercontent-a.akamaihd.net", "steamuserimages-a.akamaihd.net", "steamvideo-a.akamaihd.net",
    )
    others = (
        ("xz.pphimalayanrt.com", 1039), ("client-update.queniuqe.com", 1039),
        ("cache1-syd1.steamcontent.com", 1039), ("alibaba.cdn.steampipe.steamcontent.com", 1039),
        ("ext1-hkg1.steamserver.net", 1039), ("cm.steampowered.com", 1039),
        ("client-download.steampowered.com", 1039), ("cdn.cloudflare.steamstatic.com", 1039),
        ("steamuserimages-a.akamaihd.net.invalid", 0), ("steambroadcast.example.org", 0),
        ("steamstore.invalid", 0), ("notsteamcontent.com", 0), ("cache.steamcontent.com.invalid", 0),
        ("dl.steam.clngaa.com.invalid", 0), ("notdl.steam.clngaa.com", 0),
        ("other.dl.steam.clngaa.com", 0), ("other.clngaa.com", 0), ("clngaa.com", 0),
        ("other.dl.eccdnx.com", 0), ("other.wmsj.cn", 0), ("other.8686c.com", 0),
        ("other.akamaihd.net", 0), ("other.akamaized.net", 0), ("other.pphimalayanrt.com", 0),
        ("szbdyd.com", 0), ("cdn.ubi.com", 3001 if version >= 19 else 0),
        ("pin-river.data.ea.com", 3002 if version >= 19 else 0),
        ("download.epicgames.com", 1040), ("epicgames-download1.akamaized.net", 1040),
        ("us.cdn.blizzard.com", 1041), ("gs2.ww.prod.dl.playstation.net", 1098),
        ("assets1.xboxlive.com", 1099), ("xvcf2.xboxlive.com", 1099),
        ("atum.hac.lp1.d4c.nintendo.net", 1100), ("hac.lp1.d4c.nintendo.net", 0),
        ("other.d4c.nintendo.net", 0), ("lolstatic-a.akamaihd.net", 1102),
        ("resources.download.minecraft.net", 1106), ("prd-priconne-redive.akamaized.net", 1256),
        ("patchcdn.pathofexile.com", 1266), ("cod-assets.cdn.callofduty.com", 1272),
        ("patch-dl.ffxiv.com", 1278),
    )
    if version >= 19:
        others += (
            ("store.steampowered.com", 1039), ("api.steampowered.com", 1039),
            ("chat.steamcommunity.com", 1039), ("login.steamchina.com", 1039),
            ("other.cdn-qc.content.steamchina.com", 1039), ("dir-update.wegame.com.cn", 5002),
            ("www.wegame.com.cn", 3342), ("ptlogin2.wegame.com.cn", 3342),
            ("wegame.gtimg.com", 3342), ("keepalive.wegame.com.cn", 3342),
            ("gamedl.qq.com", 5026), ("downloadtpt.gamedl.qq.com", 5026),
            ("stat.gamedl.qq.com", 0), ("dldir1.qq.com", 0), ("down.qq.com", 0),
            ("dir-update.wegame.com.cn.invalid", 0), ("cdn.qq.com", 0),
            ("account.battle.net", 1041), ("blzdist-wow.necdn.leihuo.netease.com", 5004),
            ("store.epicgames.com", 1040), ("account.xboxlive.com", 1099),
            ("uplaypc-s-ubisoft.cdn.ubi.com", 5005), ("ubiservices.cdn.ubi.com", 3001),
            ("prod.cloudflare.cdn.ea.com", 5006), ("gog-cdn.akamaized.net", 5011),
            ("gamedownloads-rockstargames-com.akamaized.net", 5012), ("content.cdp.bethesda.net", 5013),
            ("riot-client.dyn.riotcdn.net", 5014), ("lol.dyn.riotcdn.net", 5015),
            ("wildrift.dyn.riotcdn.net", 5017), ("cdn-patch.swtor.com", 5025),
        )
    dst = "198.51.100.20"
    for host, owner in tuple((name, 1039) for name in steam) + others:
        sid = owner if version >= 18 else 0
        if version >= 19:
            sid = TRANSFER_OWNERS.get(host, sid)
        request = f"GET /depot/1 HTTP/1.1\r\nHost: {host.upper()}:80\r\n\r\n".encode("ascii")
        yield (dst, "tcp", 80, request, host, sid, "http_host")
        yield (dst, "tcp", 443, client_hello(host), host, sid, "tls_sni")
        yield (dst, "tcp", 853, client_hello(host), host, 0, "tls_sni")
    yield (dst, "tcp", 443, no_sni_hello(), "", 0, "none")
    yield (dst, "udp", 443, b"", "", 0, "none")


def expanded_cases(version):
    # Hand-selected client requests, false friends and shared-host boundaries.
    # Exercise the same tuple across applications and catalogue generations.
    dst = "198.51.100.20"
    for host, minimum, sid in (
            ("static3.cdn.ubi.com", 19, 3001), ("ubistatic1-a.akamaihd.net", 19, 3001),
            ("lvlt.cdn.ea.com", 19, 5006), ("origin-a.akamaihd.net", 19, 5006),
            ("win.uu.163.com", 19, 3035), ("fnnas.com", 19, 3318),
            ("ugnas.com", 19, 3319), ("ha.api.io.mi.com", 19, 3323),
            ("wegame.com.cn", 19, 3342), ("api.individual.githubcopilot.com", 19, 3349),
            ("code.visualstudio.com", 19, 3354), ("zerotier.com", 19, 3397),
            ("leetcode.cn", 19, 3701), ("nordlayer.com", 19, 4378),
            ("pkgupdate7.synology.com", 20, 3404), ("update.qnap.com", 20, 3406),
            ("downloads.marketplace.jetbrains.com", 20, 3561),
            ("clientconfig.rpg.riotgames.com", 20, 3824),
            ("notcdn.ubi.com", 0, 0), ("elsewhere.ubi.com", 0, 0),
            ("other.data.ea.com", 0, 0), ("other.163.com", 0, 0),
            ("customer.synology.me", 0, 0), ("tenant.quickconnect.to", 0, 0),
            ("home.myqnapcloud.com", 0, 0), ("tenant.github.io", 0, 0),
            ("random.cloudfront.net", 0, 0), ("unrelated.azurewebsites.net", 0, 0),
            ("other.s3.amazonaws.com", 0, 0), ("other.blob.core.windows.net", 0, 0),
            ("other.mi.com", 0, 0), ("cdn.ubi.com.invalid", 0, 0)):
        expected = sid if version >= minimum else 0
        yield (dst, "tcp", 443, client_hello(host), host, expected, "tls_sni")
        request = f"GET / HTTP/1.1\r\nHost: {host.upper()}:80\r\n\r\n".encode("ascii")
        yield (dst, "tcp", 80, request, host, expected, "http_host")
        yield (dst, "tcp", 853, client_hello(host), host, 0, "tls_sni")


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
        ("mirrors4.tuna.tsinghua.edu.cn", 1131), ("mirrors6.tuna.tsinghua.edu.cn", 1131),
        ("m.kugou.com", 1133),
        ("m.kuwo.cn", 1134), ("m.ximalaya.com", 1135), ("lf-luna.qishui.com", 1136),
        ("m.qtfm.cn", 1137), ("player.mgtv.com", 1138), ("live.acfun.cn", 1139),
        ("news.cctv.com", 1141), ("sapi.yangshipin.cn", 1142), ("movie.douban.com", 1144),
        ("list.vip.com", 1147), ("app.zhipin.com", 1153), ("car.autohome.com.cn", 1155),
        ("cdn.weread.qq.com", 1158), ("cfhd.cf.qq.com", 1163), ("juequling.mihoyo.com", 1165),
        ("id5.res.netease.com", 1166), ("yys.res.netease.com", 1167),
        ("party.res.netease.com", 1168), ("m.yjwujian.cn", 1169), ("www.taptap.com", 1170),
        ("www.roblox.cn", 1171), ("www.linkedin.cn", 1175), ("bbs.huorong.cn", 1185),
    )
    # Pin the reviewed service owners independently of the input catalogue.
    # Secondary hosts must stay unknown until the v11 update is selected.
    reviewed_v10 = (
        ("www.yuanshen.com", 1104), ("home.soulapp.cn", 1186), ("tantanapp.com", 1187),
        ("web.immomo.com", 1188), ("maimai.cn", 1189), ("www.yuque.com", 1190),
        ("ws.shimo.im", 1191), ("monday.com", 1192), ("trello.com", 1193), ("app.asana.com", 1194),
        ("yuanbao.tencent.com", 1195), ("ima.qq.com", 1196), ("klingai.com", 1197),
        ("api.hunyuan.tencent.com", 1198), ("chat.baidu.com", 1199), ("chatglm.cn", 1200),
        ("my.chsi.com.cn", 1201), ("yz.chsi.com.cn", 1202), ("mooc.study.163.com", 1203),
        ("www.xuetangx.com", 1204), ("pc.chaoxing.com", 1205), ("www.zuoyebang.com", 1206),
        ("www.yuanfudao.com", 1207), ("smartcourse.zhihuishu.com", 1208), ("jobs.51job.com", 1209),
        ("m.liepin.com", 1210), ("m.yingjiesheng.com", 1211), ("www.kanzhun.com", 1212),
        ("web-api.csdn.net", 1213), ("www.cnblogs.com", 1214), ("segmentfault.com", 1215),
        ("codeberg.org", 1216), ("www.postman.com", 1217), ("vercel.com", 1218),
        ("app.netlify.com", 1219), ("replit.com", 1220), ("web.teamviewer.com", 1221),
        ("console.sunlogin.oray.com", 1222), ("console.todesk.com", 1223), ("rustdesk.com", 1224),
        ("www.splashtop.com", 1225), ("user.weiyun.com", 1226), ("workspace.jianguoyun.com", 1227),
        ("up.woozooo.com", 1228), ("115.com", 1229), ("www.123pan.com", 1230),
        ("pan.xunlei.com", 1231), ("mega.nz", 1232), ("cloud.siliconflow.cn", 1233),
        ("api.manus.im", 1234), ("app.apifox.com", 1235), ("smart.processon.com", 1236),
        ("boardmix.cn", 1237), ("miro.com", 1238), ("client-api.linear.app", 1239),
        ("mcp.jsfiddle.net", 1240), ("dashboard.render.com", 1241), ("railway.com", 1242),
        ("fly.io", 1243), ("dash.parsec.app", 1244), ("www.dwservice.net", 1245),
        ("cloud.app.box.com", 1246), ("www.mediafire.com", 1247), ("cp.sync.com", 1248),
        ("m.coolapk.com", 1249), ("ak.hypergryph.com", 1250), ("endfield.gryphline.com", 1251),
        ("mc.kurogames.com", 1252), ("www.bluearchive-cn.com", 1253),
        ("maplestory.nexon.com", 1254), ("game.granbluefantasy.jp", 1255),
        ("priconne-redive.jp", 1256), ("umamusume.jp", 1257), ("blhx.biligame.com", 1258),
        ("honkaiimpact3.hoyoverse.com", 1259), ("tot.hoyoverse.com", 1260),
        ("worldofwarcraft.blizzard.com", 1261), ("d4.blizzard.cn", 1262),
        ("hearthstone.blizzard.com", 1263), ("overwatch.blizzard.com", 1264), ("wf.qq.com", 1265),
        ("poe.qq.com", 1266), ("infinitynikki.infoldgames.com", 1267),
        ("loveanddeepspace.infoldgames.com", 1268), ("re1999.bluepoch.com", 1269),
        ("gf2.sunborngame.com", 1270), ("summonerswar.com", 1271), ("www.callofduty.com", 1272),
        ("pubg.com", 1273), ("unite.pokemon.com", 1274), ("pokemongo.com", 1275),
        ("www.dota2.com", 1276), ("www.counter-strike.net", 1277), ("ff.web.sdo.com", 1278),
        ("www.playlostark.com", 1279), ("evepc.163.com", 1280),
        ("teamfighttactics.leagueoflegends.com", 1281), ("playruneterra.com", 1282),
        ("monsterhunternow.com", 1283), ("fate-go.us", 1284), ("lolm.qq.com", 1285),
        ("speed.qq.com", 1286), ("x5.qq.com", 1287), ("codm.qq.com", 1288), ("hyrz.qq.com", 1289),
        ("jx3.xoyo.com", 1290), ("xyq.163.com", 1291), ("dh2.163.com", 1292),
        ("stzb.163.com", 1293), ("hy.163.com", 1294), ("wuxia.qq.com", 1295),
        ("zhuxian.wanmei.com", 1296), ("ht.wanmei.com", 1297), ("n.163.com", 1298),
        ("pns.kurogames.com", 1299), ("xqn.163.com", 1300), ("www.yysls.cn", 1301),
        ("cfm.qq.com", 1302), ("www.miguvideo.com", 1303), ("m.tv.sohu.com", 1304),
        ("www.yy.com", 1305), ("www.huajiao.com", 1306), ("www.inke.cn", 1307),
        ("movie.le.com", 1308), ("www.pptv.com", 1309), ("m.fun.tv", 1310),
        ("fm.missevan.com", 1311), ("kg.qq.com", 1312), ("www.kuaikanmanhua.com", 1313),
        ("ac.qq.com", 1314), ("ds.163.com", 1315), ("www.miyoushe.com", 1316),
        ("xiaoheihe.cn", 1317), ("ymzx.qq.com", 1318), ("ld1.gdl.netease.com", 0),
        ("ld2.gdl.netease.com", 0), ("passportapi.115.com", 0), ("gdl.netease.com", 0),
        ("other.gdl.netease.com", 0), ("nsh.gdl.netease.com.invalid", 0), ("notxiaoheihe.cn", 0),
        ("other.xiaoheihe.cn", 0), ("other.miyoushe.com", 0), ("other.yuanshen.com", 0),
        ("ymzx.qq.com.invalid", 0), ("qq.com", 0), ("oray.com", 0), ("other.chsi.com.cn", 0),
        ("tenant.vercel.app", 0), ("tenant.netlify.app", 0), ("api.github.com.invalid", 0),
        ("notweixin.qq.com", 0), ("weixin.qq.com.invalid", 0),
    )
    reviewed_v11 = (
        ("www.soulapp.cn", 1186), ("live-api.immomo.com", 1188), ("www.immomo.com", 1188),
        ("download.immomo.com", 1188), ("cdn.yuque.com", 1190), ("uploader.shimo.im", 1191),
        ("shimo.im", 1191), ("asana.com", 1194), ("static.yuanbao.tencent.com", 1195),
        ("klingai.kuaishou.com", 1197), ("p2-kling.klingai.com", 1197),
        ("p4-kling.klingai.com", 1197), ("s15-kling.klingai.com", 1197),
        ("hunyuan.tencent.com", 1198), ("yiyan.baidu.com", 1199), ("original.chatglm.cn", 1200),
        ("www.chsi.com.cn", 1201), ("xjxl.chsi.com.cn", 1201), ("www.icourse163.org", 1203),
        ("static-cdn.xuetangx.com", 1204), ("storagecdn.xuetangx.com", 1204),
        ("www.chaoxing.com", 1205), ("www.zhihuishu.com", 1208), ("assets.zhihuishu.com", 1208),
        ("file.zhihuishu.com", 1208), ("jianli.51job.com", 1209), ("m.51job.com", 1209),
        ("www.51job.com", 1209), ("www.liepin.com", 1210), ("www.yingjiesheng.com", 1211),
        ("blog.csdn.net", 1213), ("www.csdn.net", 1213), ("download.csdn.net", 1213),
        ("assets.cnblogs.com", 1214), ("static.segmentfault.com", 1215),
        ("docs.codeberg.org", 1216), ("learning.postman.com", 1217), ("assets.vercel.com", 1218),
        ("www.netlify.com", 1219), ("developers.netlify.com", 1219), ("docs.netlify.com", 1219),
        ("cdn.replit.com", 1220), ("docs.replit.com", 1220), ("www.teamviewer.com", 1221),
        ("download.teamviewer.com", 1221), ("sunlogin.oray.com", 1222),
        ("enterprise.todesk.com", 1223), ("www.todesk.com", 1223), ("www.weiyun.com", 1226),
        ("img.weiyun.com", 1226), ("www.jianguoyun.com", 1227), ("help.jianguoyun.com", 1227),
        ("www.lanzou.com", 1228), ("down.115.com", 1229), ("pc.115.com", 1229),
        ("cdnres.115.com", 1229), ("statics.123pan.com", 1230), ("xlpan.xunlei.com", 1231),
        ("open.xunlei.com", 1231), ("www.xunlei.com", 1231), ("pc.xunlei.com", 1231),
        ("static-pan.xunlei.com", 1231), ("mega.io", 1232), ("www.siliconflow.cn", 1233),
        ("manus.im", 1234), ("download.manus.im", 1234), ("apifox.com", 1235),
        ("cdn.apifox.com", 1235), ("docs.apifox.com", 1235), ("www.processon.com", 1236),
        ("pocdn.processon.com", 1236), ("cms.boardmix.cn", 1237), ("developers.miro.com", 1238),
        ("linear.app", 1239), ("static.linear.app", 1239), ("jsfiddle.net", 1240),
        ("render.com", 1241), ("docs.render.com", 1241), ("docs.fly.io", 1243),
        ("parsec.app", 1244), ("www.box.com", 1246), ("developer.box.com", 1246),
        ("static.mediafire.com", 1247), ("www.sync.com", 1248), ("coolapk.com", 1249),
        ("dl.coolapk.com", 1249), ("developer.coolapk.com", 1249), ("static.coolapk.com", 1249),
        ("www.arknights.global", 1250), ("endfield.hypergryph.com", 1251),
        ("wutheringwaves.kurogames.com", 1252), ("www.bluearchive.jp", 1253),
        ("www.azurlane.jp", 1258), ("www.bh3.com", 1259), ("wd.mihoyo.com", 1260),
        ("wow.blizzard.cn", 1261), ("diablo4.blizzard.com", 1262), ("hs.blizzard.cn", 1263),
        ("ow.blizzard.cn", 1264), ("www.warframe.com", 1265), ("content.warframe.com", 1265),
        ("www.pathofexile.com", 1266), ("infinitynikki.nuanpaper.com", 1267),
        ("gf2exilium.sunborngame.com", 1270), ("pubg.qq.com", 1273), ("pokemongolive.com", 1275),
        ("www.dota2.com.cn", 1276), ("www.csgo.com.cn", 1277), ("na.finalfantasyxiv.com", 1278),
        ("www.eveonline.com", 1280), ("fgo.biligame.com", 1284), ("www.fate-go.jp", 1284),
        ("xyq.gdl.netease.com", 1291), ("nsh.gdl.netease.com", 1298), ("nsh.gph.netease.com", 1298),
        ("nshlite.gdl.netease.com", 1298), ("nshlite.gph.netease.com", 1298),
        ("qnupdate.gdl.netease.com", 1300), ("pcdown.miguvideo.com", 1303), ("tv.sohu.com", 1304),
        ("pclive.huajiao.com", 1306), ("tv.le.com", 1308), ("www.le.com", 1308),
        ("www.fun.tv", 1310), ("www.missevan.com", 1311), ("m.ac.qq.com", 1314),
    )
    # Pin all 33 v12 hosts to independently reviewed owners. In particular
    # miyoushe.com is still a negative for v10/v11, unlike www.miyoushe.com.
    reviewed_v12 = (
        ("conn.wemeet.tencent.com", 1061), ("updatecdn.meeting.qq.com", 1061),
        ("updatecdnv6.meeting.qq.com", 1061), ("recordvideo.meeting.tencent.com", 1061),
        ("ws-mercury.meeting.tencent.com", 1061), ("api.meeting.qq.com", 1061),
        ("source.meeting.qq.com", 1061), ("recordimg.meeting.tencent.com", 1061),
        ("wsactivity.meeting.tencent.com", 1061), ("offlineproc.meeting.tencent.com", 1061),
        ("imimage.meeting.tencent.com", 1061), ("mcp.meeting.tencent.com", 1061),
        ("cgi.corp.meeting.tencent.com", 1061), ("access-3d.meeting.tencent.com", 1061),
        ("bizsetting.meeting.tencent.com", 1061), ("ws.wemeet.tencent.com", 1061),
        ("liveplay.wemeet.tencent.com", 1061), ("wx.api.wemeet.tencent.com", 1061),
        ("api.corp.wemeet.tencent.com", 1061), ("workspace.turns.goog", 0),
        ("meet.turns.goog", 1060), ("oneclient.sfx.ms", 1027), ("dldir.y.qq.com", 1063),
        ("piston-meta.mojang.com", 1106), ("piston-data.mojang.com", 1106),
        ("libraries.minecraft.net", 1106), ("d.douyuba.cn", 1071),
        ("d90.gdl.netease.com", 1169), ("ma79.gdl.netease.com", 1280),
        ("valorant.secure.dyn.riotcdn.net", 1108), ("wuxia.cdn.qq.com", 1295),
        ("miyoushe.com", 1316), ("yuanshen.com", 1104), ("juequling.com", 1165),
        ("notconn.wemeet.tencent.com", 0), ("other.meeting.tencent.com", 0),
        ("other.meeting.qq.com", 0), ("conn.corp.wemeet.tencent.com", 0),
        ("other.turns.goog", 0), ("other.sfx.ms", 0), ("g.live.com", 0),
        ("other.mojang.com", 0), ("other.minecraft.net", 0), ("other.douyuba.cn", 0),
        ("other.secure.dyn.riotcdn.net", 0), ("other.cdn.qq.com", 0),
        ("d90.gdl.netease.com.invalid", 0), ("notma79.gdl.netease.com", 0),
        ("other.juequling.com", 0), ("miyoushe.com.invalid", 0),
    )
    reviewed_v13 = (
        ("hw3.douyucdn2.cn", 1071), ("hwa.douyucdn2.cn", 1071),
        ("h5vv6.video.qq.com", 1014), ("bkh5vv.video.qq.com", 1014),
        ("av.video.qq.com", 1014), ("dm.video.qq.com", 1014),
        ("node.video.qq.com", 1014),
        ("cache.video.iqiyi.com", 1069),
        ("retry-cache.video.iqiyi.com", 1069),
        ("access.if.iqiyi.com", 1069),
        ("pcw-data.video.iqiyi.com", 1069),
        ("cmts.iqiyi.com", 1069), ("bar-i.iqiyi.com", 1069),
        ("pcw-api.iqiyi.com", 1069), ("api.youku.com", 1070),
        ("api.live.cntv.cn", 1141), ("webapi.miguvideo.com", 1303),
        ("vg.miguvideo.com", 1303),
        ("not.hw3.douyucdn2.cn", 0), ("child.hwa.douyucdn2.cn", 0),
        ("h5vv6.video.qq.com.invalid", 0), ("notcache.video.iqiyi.com", 0),
        ("api.youku.com.invalid", 0), ("other.live.cntv.cn", 0),
        ("webapi.miguvideo.com.invalid", 0),
    )
    # Service 2100 groups named mirror sites. Other campus applications,
    # unrelated mirror lookalikes and rsync stay unknown.
    reviewed_v14 = (
        ("ftp.sjtu.edu.cn", 2100), ("mirror.bjtu.edu.cn", 2100),
        ("mirror.lzu.edu.cn", 2100), ("mirror.neu.edu.cn", 2100),
        ("mirror.nju.edu.cn", 2100), ("mirror.nyist.edu.cn", 2100),
        ("mirror.sjtu.edu.cn", 2100), ("mirror.sysu.edu.cn", 2100),
        ("mirrors.bfsu.edu.cn", 2100), ("mirrors.bupt.edu.cn", 2100),
        ("mirrors.cernet.edu.cn", 2100), ("mirrors.cqu.edu.cn", 2100),
        ("mirrors.cqupt.edu.cn", 2100), ("mirrors.ha.edu.cn", 2100),
        ("mirrors.hit.edu.cn", 2100), ("mirrors.hust.edu.cn", 2100),
        ("mirrors.jcut.edu.cn", 2100), ("mirrors.jlu.edu.cn", 2100),
        ("mirrors.lzu.edu.cn", 2100), ("mirrors.neusoft.edu.cn", 2100),
        ("mirrors.njtech.edu.cn", 2100), ("mirrors.nju.edu.cn", 2100),
        ("mirrors.njupt.edu.cn", 2100), ("mirrors.nwafu.edu.cn", 2100),
        ("mirrors.pku.edu.cn", 2100), ("mirrors.qlu.edu.cn", 2100),
        ("mirrors.sau.edu.cn", 2100), ("mirrors.sdu.edu.cn", 2100),
        ("mirrors.shanghaitech.edu.cn", 2100), ("mirrors.sjtug.sjtu.edu.cn", 2100),
        ("mirrors.sustech.edu.cn", 2100), ("mirrors.wsyu.edu.cn", 2100),
        ("mirrors.xjtu.edu.cn", 2100), ("mirrors.ynu.edu.cn", 2100),
        ("mirrors.zju.edu.cn", 2100), ("mirrors.example.edu.cn", 0),
        ("mirrors.ustc.edu.cn.invalid", 0), ("www.ustc.edu.cn", 0),
        ("rsync.mirrors.ustc.edu.cn", 0), ("docker.mirrors.ustc.edu.cn", 0),
        ("foo.mirrors.nju.edu.cn", 0), ("mirrors4.ustc.edu.cn", 0),
        ("notmirrors.sjtug.sjtu.edu.cn", 0), ("tuna.tsinghua.edu.cn", 0),
    )
    reviewed_v15 = (
        ("aosp.tuna.tsinghua.edu.cn", 1131), ("arch-archive.tuna.tsinghua.edu.cn", 1131),
        ("pypi.tuna.tsinghua.edu.cn", 1131), ("cernet.mirrors.ustc.edu.cn", 1132),
        ("chinanet.mirrors.ustc.edu.cn", 1132), ("cmcc.mirrors.ustc.edu.cn", 1132),
        ("ipv4.mirrors.ustc.edu.cn", 1132), ("ipv6.mirrors.ustc.edu.cn", 1132),
        ("unicom.mirrors.ustc.edu.cn", 1132), ("help.mirrors.cernet.edu.cn", 2100),
        ("mirror4.nyist.edu.cn", 2100), ("mirror6.nyist.edu.cn", 2100),
        ("mirrors4.bfsu.edu.cn", 2100), ("mirrors6.bfsu.edu.cn", 2100),
        ("mirrors4.ha.edu.cn", 2100), ("mirrors6.ha.edu.cn", 2100),
        ("mirrors4.hit.edu.cn", 2100), ("mirrors6.hit.edu.cn", 2100),
        ("mirrors4.sau.edu.cn", 2100), ("mirrors6.sau.edu.cn", 2100),
    )
    # Keep the mirror request separate from any subsequent access-control
    # redirect. A campus name, sibling, child or lookalike is not sufficient.
    reviewed_v16 = (
        ("mirrors.dgut.edu.cn", 2100), ("mirrors.scau.edu.cn", 2100),
        ("nic.dgut.edu.cn", 0), ("www.scau.edu.cn", 0),
        ("mirror.dgut.edu.cn", 0), ("mirror.scau.edu.cn", 0),
        ("notmirrors.dgut.edu.cn", 0), ("notmirrors.scau.edu.cn", 0),
        ("test.mirrors.dgut.edu.cn", 0), ("test.mirrors.scau.edu.cn", 0),
        ("mirrors.dgut.edu.cn.invalid", 0), ("mirrors.scau.edu.cn.invalid", 0),
    )
    for minimum, cases in ((8, reviewed_v8), (9, reviewed_v9),
                           (10, reviewed_v10), (11, reviewed_v11),
                           (12, reviewed_v12), (13, reviewed_v13),
                           (14, reviewed_v14), (15, reviewed_v15),
                           (16, reviewed_v16)):
        for host, sid in cases:
            if version >= 19 and host in TRANSFER_OWNERS:
                sid = TRANSFER_OWNERS[host]
            yield (dst, "tcp", 443, client_hello(host), host, sid if version >= minimum else 0, "tls_sni")
            yield (dst, "tcp", 853, client_hello(host), host, 0, "tls_sni")
            request = f"GET / HTTP/1.1\r\nHost: {host}\r\n\r\n".encode("ascii")
            http_sid = 1130 if version >= 8 and host == "ctldl.windowsupdate.com" else 0
            if version >= 19 and host in TRANSFER_OWNERS:
                http_sid = sid
            if version >= max(14, minimum) and sid in (1131, 1132, 2100):
                http_sid = sid
            yield (dst, "tcp", 80, request, host, http_sid, "http_host")
    # No hostname is sampled on these ports. Reusing a previous mirror's
    # address is insufficient, including when a later connection lacks SNI.
    for proto, port in (("tcp", 8443), ("tcp", 8080), ("udp", 80), ("tcp", 443)):
        yield (dst, proto, port, b"", "", 0, "none")
    # This was an intentional v11 negative. The registered root is only
    # attributed after v12 adds its exact rule. Keep the older expectation so
    # a regression cannot silently widen the v11 catalogue.
    if version < 12:
        host = "miyoushe.com"
        yield (dst, "tcp", 443, client_hello(host), host, 0, "tls_sni")
        yield (dst, "tcp", 853, client_hello(host), host, 0, "tls_sni")
        request = f"GET / HTTP/1.1\r\nHost: {host}\r\n\r\n".encode("ascii")
        yield (dst, "tcp", 80, request, host, 0, "http_host")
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


def replay_game_learning(run, rules, work):
    """Distinct targets can use distinct groups. A conflicting tuple loses its lease."""
    events, owners, expected = [], [], set()

    def connect(host, target, sid, *, port=443, path="/", client="192.0.2.10", lease=True):
        index = len(owners) + 1
        owners.append(sid)
        dst = f"198.51.100.{target}"
        key = dict(abi=1, client=client, dst=dst, proto="tcp", sport=51000 + index,
                   port=port, cookie=index, born=index + 2000)
        payload = (client_hello(host) if port == 443 else
                   f"GET {path} HTTP/1.1\r\nHost: {host}\r\n\r\n".encode("ascii"))
        events.append(event(**key, event="fragment", offset=0, ordinal=1, fragment=payload.hex()))
        events.append(event(**key, event="final", issued=1, flags=3, up_bytes=50, down_bytes=90))
        if lease:
            expected.add((client, dst, "tcp", str(port), str(sid)))

    for target, (host, sid) in enumerate((("store.steampowered.com", 1039), ("dl.steam.clngaa.com", 5001),
                                          ("ptlogin2.wegame.com.cn", 3342), ("dir-update.wegame.com.cn", 5002),
                                          ("downloadtpt.gamedl.qq.com", 5026)), 1):
        for port in (443, 80):
            connect(host, target, sid, port=port)
    # Same client, IP and port, different SNI. A third observation must
    # not reinstate a conflicting lease. Other clients and ports are isolated.
    for host, sid in [("dl.steam.clngaa.com", 5001), ("store.steampowered.com", 1039),
                      ("dl.steam.clngaa.com", 5001)]:
        connect(host, 6, sid, lease=False)
    connect("dl.steam.clngaa.com", 6, 5001, port=80)
    connect("store.steampowered.com", 6, 1039, client="192.0.2.11")
    connect("dir-update.wegame.com.cn", 7, 5002, lease=False)
    connect("unlisted.invalid", 7, 0, lease=False)
    connect("wegame.gtimg.com", 8, 3342, lease=False)
    win = "/tgc/wegame/miniloader/WeGameMiniLoader.std.8.12.28.1027.exe"
    mac = "/wg/wegamemac/distribution/1.0.7/arm64/example/WeGame-1.0.7-arm64.dmg"
    for target, (host, path, owner) in enumerate((
            ("dldir1.qq.com", win + "?private-sentinel", 5002), ("down.qq.com", mac, 5002),
            ("down.qq.com", win, 0), ("dldir1.qq.com", mac, 0), ("other.qq.com", win, 0),
            ("dldir1.qq.com", win + ".html", 0), ("dldir1.qq.com", "/?url=" + win, 0),
            ("down.qq.com", mac.replace("arm64", ".."), 0),
            ("dldir1.qq.com", "/other.exe", 0)), 9):
        connect(host, target, owner, port=80, path=path, lease=False)
    with tempfile.TemporaryDirectory(dir=work, prefix="fl-games-") as tmp:
        state = Path(tmp) / "state"
        run("--input", "-", "--state-dir", state, "--rules", rules, "--http", "--learning",
            "--detail-seconds", "60", "--profile", "tiny", input="\n".join(events) + "\n")
        leases = [line.split() for line in (state / "learn.txt").read_text().splitlines()]
        assert {tuple(row[:5]) for row in leases} == expected, leases
        assert all(0 < int(row[5]) <= 60 for row in leases)
        raw = (state / "records.json").read_bytes()
        assert b"private-sentinel" not in raw and b"WeGameMiniLoader" not in raw
        got = [r["id"] for r in reversed(json.loads(raw)["rows"])]
        assert got == owners, (got, owners)
    print(f"Game learning: {len(owners)} connections, {len(expected)} isolated leases and shared-host checks passed")


def replay_catalog(run, rules, source=ROOT / "engine/rules/services.json"):
    if not __debug__:
        raise SystemExit("catalogue checks require Python assertions")
    data = json.loads(Path(source).read_bytes())
    names = {s["id"]: s["name"] for s in data["services"]}
    names[0] = ""
    cases = (list(attribution_cases(data["version"])) + list(game_download_cases(data["version"])) +
             list(expanded_cases(data["version"])) +
             list(domain_cases(data["services"])) + list(endpoint_cases(data["endpoints"])))
    totals = Counter()
    work = ROOT / ".local" if sys.platform == "win32" else None
    if work is not None:
        work.mkdir(exist_ok=True)
    replay_gaps(run, rules, work)
    if data["version"] >= 19:
        replay_game_learning(run, rules, work)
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
            if not sid and not host and proto == "tcp" and port == 443:
                reason = "no_evidence"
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
