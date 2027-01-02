# SPDX-License-Identifier: GPL-2.0-only
"""Fixed v19 game transfer boundaries. Only literal, reviewed names can override a parent.

Each tuple is (ordinary service ID, transfer label, names). A leading '*.' refers
to an existing strict subdomain rule, never to an implicit wildcard. See
docs/RULE_SOURCES_V19.md for attribution and shared-host limitations.
"""
DOWNLOADS = {
    5001: (1039, "Steam 下载", """
        dl.steam.clngaa.com dl.steam.ksyna.com st.dl.bscstorage.net st.dl.eccdnx.com
        st.dl.pinyuncloud.com steampipe.steamcontent.tnkjmec.com steamcontent.com
        *.steamcontent.com steampipe.akamaized.net steampipe-kr.akamaized.net
        steampipe-partner.akamaized.net xz.pphimalayanrt.com client-update.queniuqe.com
        lv.queniujq.cn cdn-ali.content.steamchina.com cdn-qc.content.steamchina.com
        cdn-ws.content.steamchina.com client-download.steampowered.com
        client-update.steampowered.com trts.baishancdnx.cn st-bak.viv.wanwang.space
        steam.eca.qtlglb.com steam.naeu.qtlglb.com steam.ru.qtlglb.com
        edge.steam-dns.top.comcast.net"""),
    5002: (3342, "WeGame 下载", "dir-update.wegame.com.cn"),
    5003: (1040, "Epic Games 下载", """
        download.epicgames.com download2.epicgames.com download3.epicgames.com
        download4.epicgames.com fastly-download.epicgames.com cloudflare.epicgamescdn.com
        egs-cloudfront-chunks.epicgamescdn.com egdownload.fastly-edge.com
        epicgames-download1.akamaized.net epicgames-download1-1251447533.file.myqcloud.com
        cdn1.epicgames.com cdn2.epicgames.com"""),
    5004: (1041, "暴雪战网下载", """
        cdn.blizzard.com *.cdn.blizzard.com dist.blizzard.com level3.blizzard.com
        level3.ssl.blizzard.com blzddist1-a.akamaihd.net blzddist2-a.akamaihd.net
        blzddist3-a.akamaihd.net blzddistkr1-a.akamaihd.net blizzard.gcdn.cloudn.co.kr
        blzdist-phx.necdn.leihuo.netease.com blzdist-wow.necdn.leihuo.netease.com
        blzdist-hs.necdn.leihuo.netease.com blzdist-di.necdn.leihuo.netease.com
        blzdist-ow.necdn.leihuo.netease.com blzdist-d3.necdn.leihuo.netease.com"""),
    5005: (3001, "育碧 Ubisoft Connect 下载", """
        uplaypc-s-ubisoft.cdn.ubi.com uplaypc-s-ubisoft-ww.cdn.ubi.com ubisoftconnect.cdn.ubi.com
        ubisoftconnect.eo-edgefunctions7.com uplaypc-s-ubisoft.cdn.ubionline.com.cn"""),
    5006: (3002, "EA app 下载", """
        lvlt.cdn.ea.com origin-a.akamaihd.net prod.cloudflare.cdn.ea.com autopatch.juno.ea.com"""),
    5007: (1098, "PlayStation 下载", """
        dl.playstation.net *.dl.playstation.net gs2-ww-prod.psn.akadns.net
        gs2.ww.prod.dl.playstation.net.edgesuite.net"""),
    5008: (1099, "Xbox 下载", """
        assets1.xboxlive.com assets2.xboxlive.com xvcf1.xboxlive.com xvcf2.xboxlive.com
        assets1.xboxlive.cn assets2.xboxlive.cn download.xbox.com download.xbox.com.edgesuite.net
        assets1.xboxlive.com.nsatc.net assets1.xboxlive.com.edgesuite.net"""),
    5009: (1100, "任天堂下载", """
        atum.hac.lp1.d4c.nintendo.net atum-5a8.hac.lp1.d4c.nintendo.net
        atumn.hac.lp1.d4c.nintendo.net atum.hac.p01.d4c.nintendo.net
        ccs.cdn.wup.shop.nintendo.net.edgesuite.net"""),
    5010: (1106, "Minecraft 下载", """
        resources.download.minecraft.net launcher.mojang.com piston-data.mojang.com libraries.minecraft.net"""),
    5011: (3017, "GOG 下载", "gog-cdn.akamaized.net gog-cdn-fastly-cp77.gog.com gog-cdn-fastly.gog.com"),
    5012: (3018, "Rockstar Games 下载", "gamedownloads-rockstargames-com.akamaized.net"),
    5013: (3021, "Bethesda 下载", "download.cdp.bethesda.net content.cdp.bethesda.net"),
    5014: (3824, "拳头 Riot Games 下载", """
        riot-client.secure.dyn.riotcdn.net riot-client.dyn.riotcdn.net ks-foundation.secure.dyn.riotcdn.net
        ks-foundation.dyn.riotcdn.net global.dyn.riotcdn.net"""),
    5015: (1102, "英雄联盟下载", "lol.secure.dyn.riotcdn.net lol.dyn.riotcdn.net"),
    5016: (1108, "无畏契约下载", "valorant.secure.dyn.riotcdn.net valorant.dyn.riotcdn.net"),
    5017: (1285, "英雄联盟手游下载", "wildrift.secure.dyn.riotcdn.net wildrift.dyn.riotcdn.net"),
    5018: (1266, "流放之路下载", "patchcdn.pathofexile.com"),
    5019: (1278, "最终幻想14 下载", "patch-dl.ffxiv.com"),
    5020: (1169, "永劫无间下载", "d90.gdl.netease.com"),
    5021: (1280, "星战前夜下载", "ma79.gdl.netease.com"),
    5022: (1291, "梦幻西游下载", "xyq.gdl.netease.com"),
    5023: (1298, "逆水寒下载", "nsh.gdl.netease.com nshlite.gdl.netease.com"),
    5024: (1300, "新倩女幽魂下载", "qnupdate.gdl.netease.com"),
    5025: (3839, "Star Wars: The Old Republic 下载", "cdn-patch.swtor.com"),
    # A shared games downloader has no single parent. Never assign generic QQ downloads to WeGame.
    5026: (None, "腾讯游戏下载", "gamedl.qq.com downloadtpt.gamedl.qq.com"),
}

# Exemption for a known, exact *built-in* game transfer under an existing
# ordinary platform delegation. The updater cannot grant a fresh exception.
EXACT_DOWNLOADS = {
    name: (parent, sid) for sid, (parent, _, names) in DOWNLOADS.items()
    for name in names.split() if not name.startswith("*.")
}
