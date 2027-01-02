# v18 游戏下载与平台域名

2027 年 1 月 2 日核对。v18 在 v17 上追加 180 条条件，涉及 12 个现有服务。
其中 72 个精确名称和 18 个严格子域范围各有 TLS/443、HTTP/80 两条条件。
部分根域和子域共用一个名称，去重后比 v17 多 76 个名称。总计 323 个服务、
1,216 个不同名称、1,693 条域名条件和 74 条端点条件。服务和学习开关保持原值。

## 核对依据

- [Game_dl.list](https://github.com/newton-miku/clash_rules/blob/48037ed9f8a4d3a37122850db9763e109a48e74a/rules/Game_dl.list)
  的 Steam 段含 23 个域名。旧导入器仅为该文件列出两个未出现在其中的候选。
  现在 23 个名称都可以命中 Steam，包括国内节点、完美世界分发入口和 Akamai 资源主机。
  [同一提交的其他列表](https://github.com/newton-miku/clash_rules/tree/48037ed9f8a4d3a37122850db9763e109a48e74a/rules)
  还提供 SteamCN_DL、Game_platform、Game、Xbox 候选。只按平台归属计量，
  不能由静态资源或分发入口推断玩家正在下载哪款游戏。
- [Steam 内容服务器目录](https://api.steampowered.com/IContentServerDirectoryService/GetServersForSteamPipe/v1/?cell_id=110&max_servers=100)
  核对时返回的节点包含 `dl.steam.clngaa.com`、`st.dl.eccdnx.com`、
  `xz.pphimalayanrt.com` 和 `cache1-syd1.steamcontent.com`。前三个节点的
  `https_support` 为 `unavailable`。实际列表会变，HTTP/80 需开启 Host 采样。
- [V2Fly 域名清单](https://github.com/v2fly/domain-list-community/tree/5d526cdba0b04c91c4324bf258c25025ac2dbae7/data)
  用于复核 Steam、Epic、战网、Xbox、Riot 等业务归属。
  [UK LAN Techs 的下载主机清单](https://github.com/uklans/cache-domains/tree/f7d6206f4769d6bf0274b5ad79e6bebda7753b17)
  用于核对游戏下载、补丁和主机平台。Minecraft 另核对了资源和启动器主机的 TLS 证书。
  名单包含历史分发入口，保留归属规则不能保证节点仍在提供下载。
- 不扩大到 `clngaa.com`、`akamaihd.net`、`akamaized.net`、`wmsj.cn`、
  `8686c.com` 整域。不使用关键词、任意 CIDR 或共享 CDN IP。v18 不把
  `cdn.ubi.com`、`pin-river.data.ea.com`、`szbdyd.com` 算作 Steam。
  Steam、Epic、暴雪原有服务允许在用户另行启用学习时产生短期地址提示。
  共享 IP 可能复用，观察场景建议保持默认关闭。

## 条件表

严格子域仅含完整标签下级。根域须另有精确条件。每组按顺序分配编号，每个名称先 TLS 再 HTTP。

| 服务 | 编号范围 | 方式 | 名称 |
| --- | --- | --- | --- |
| Steam (1039) | 220001–220010 | 精确 | `dl.steam.clngaa.com`、`dl.steam.ksyna.com`、`st.dl.bscstorage.net`、`st.dl.eccdnx.com`、`st.dl.pinyuncloud.com` |
| Steam (1039) | 220011–220020 | 精确 | `steampipe.steamcontent.tnkjmec.com`、`csgo.wmsj.cn`、`dota2.wmsj.cn`、`steampowered.com.8686c.com`、`steamstatic.com.8686c.com` |
| Steam (1039) | 220021–220030 | 精确 | `steampipe.akamaized.net`、`steambroadcast.akamaized.net`、`steamcdn-a.akamaihd.net`、`steamcommunity-a.akamaihd.net`、`steamstore-a.akamaihd.net` |
| Steam (1039) | 220031–220040 | 精确 | `steamusercontent-a.akamaihd.net`、`steamuserimages-a.akamaihd.net`、`steamvideo-a.akamaihd.net`、`xz.pphimalayanrt.com`、`client-update.queniuqe.com` |
| Steam (1039) | 220041–220050 | 精确 | `gstore.val.manlaxy.com`、`lv.queniujq.cn`、`steampipe-kr.akamaized.net`、`steampipe-partner.akamaized.net`、`steammobile.akamaized.net` |
| Steam (1039) | 220051–220060 | 精确 | `s.team`、`steamgames.com`、`steamcontent.com`、`steamserver.net`、`steamchina.com` |
| Steam (1039) | 220061–220066 | 精确 | `steamusercontent.com`、`steam-chat.com`、`wmsjsteam.com` |
| Steam (1039) | 220067–220076 | 严格子域 | `steam-chat.com`、`steamchina.com`、`steamcommunity.com`、`steamcontent.com`、`steampowered.com` |
| Steam (1039) | 220077–220084 | 严格子域 | `steamserver.net`、`steamstatic.com`、`steamusercontent.com`、`wmsjsteam.com` |
| Epic Games (1040) | 220085–220094 | 精确 | `download.epicgames.com`、`download2.epicgames.com`、`download3.epicgames.com`、`download4.epicgames.com`、`fastly-download.epicgames.com` |
| Epic Games (1040) | 220095–220104 | 精确 | `cdn1.epicgames.com`、`cdn2.epicgames.com`、`cloudflare.epicgamescdn.com`、`egs-cloudfront-chunks.epicgamescdn.com`、`egdownload.fastly-edge.com` |
| Epic Games (1040) | 220105–220106 | 精确 | `epicgames-download1.akamaized.net` |
| 暴雪战网 (1041) | 220107–220116 | 精确 | `cdn.blizzard.com`、`dist.blizzard.com`、`level3.blizzard.com`、`nydus.battle.net`、`blzddist1-a.akamaihd.net` |
| 暴雪战网 (1041) | 220117–220122 | 精确 | `blzddist2-a.akamaihd.net`、`blzddist3-a.akamaihd.net`、`blzddistkr1-a.akamaihd.net` |
| 暴雪战网 (1041) | 220123–220124 | 严格子域 | `cdn.blizzard.com` |
| PlayStation (1098) | 220125–220128 | 精确 | `dl.playstation.net`、`gs2-ww-prod.psn.akadns.net` |
| PlayStation (1098) | 220129–220130 | 严格子域 | `dl.playstation.net` |
| Xbox (1099) | 220131–220138 | 精确 | `xboxlive.cn`、`xboxlive.com`、`xboxservices.com`、`download.xbox.com` |
| Xbox (1099) | 220139–220144 | 严格子域 | `xboxlive.cn`、`xboxlive.com`、`xboxservices.com` |
| 任天堂 (1100) | 220145–220154 | 精确 | `ecs-lp1.hac.shop.nintendo.net`、`geisha-wup.cdn.nintendo.net`、`idbe-wup.cdn.nintendo.net`、`samurai-wup.cdn.nintendo.net`、`kanzashi-wup.cdn.nintendo.net` |
| 任天堂 (1100) | 220155–220162 | 严格子域 | `hac.lp1.d4c.nintendo.net`、`hac.lp1.eshop.nintendo.net`、`hac.p01.d4c.nintendo.net`、`hac.p01.eshop.nintendo.net` |
| 英雄联盟 (1102) | 220163–220164 | 精确 | `lolstatic-a.akamaihd.net` |
| Minecraft (1106) | 220165–220170 | 精确 | `resources.download.minecraft.net`、`launcher.mojang.com`、`launchermeta.mojang.com` |
| 公主连结Re:Dive (1256) | 220171–220174 | 精确 | `api-priconne-redive.cygames.jp`、`prd-priconne-redive.akamaized.net` |
| 流放之路 (1266) | 220175–220176 | 精确 | `patchcdn.pathofexile.com` |
| 使命召唤 (1272) | 220177–220178 | 精确 | `cod-assets.cdn.callofduty.com` |
| 最终幻想14 (1278) | 220179–220180 | 精确 | `patch-dl.ffxiv.com` |

## 离线复核

按[复现步骤](RULE_SOURCES.md#reproduce-v9-through-v18)重建历史镜像并回放。
以下命令使用本地 Clash 清单，列出每个合法 ASCII 域名的 HTTP 和 TLS 归属。
统计只针对清单字面名称，排除关键词和 IP 范围。候选输出只含内置目录和待审新增精确
TLS 主机。审计先合并累积更新，避免重复建议已覆盖的主机。

```sh
python3 -B -S engine/tools/import_public_rules.py engine/rules/services.json \
  --clash-dir .local/clash_rules/rules --audit-games --output .local/candidates.json
```

在上述提交，Game_dl 共 26 个域名，23 个在两种协议均命中 Steam。
SteamCN_DL 的 3 个域名在两种协议下也均命中。守护进程回放额外检查不同租户、
相似后缀、大小写、HTTP 端口、无 SNI 和 UDP 流量。新规则对后续连接生效，
不会重写历史记录。

## 第三方数据许可

V2Fly 和 UK LAN Techs 的上述清单分别采用下列 MIT 许可。
此声明只适用于相应的上游数据。

```text
MIT License

Copyright (c) 2017 UK LAN Techs
Copyright (c) 2018-2019 V2Ray

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
