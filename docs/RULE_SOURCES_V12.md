# FlowLoom v12 新增主机来源

v12 为 **13 个已有服务**补充 **33 个精确主机名**。全部规则要求 TCP 443 上的 TLS SNI
与主机名完整匹配，不匹配任意子域，不启用地址学习。访问网页、安装包或媒体入口只能说明
该连接访问了对应服务，无法据此判断设备上运行的进程、是否正在开会或是否正在游戏对局。

复现 v12 时，[历史镜像复现脚本](../engine/tests/update_test.py)从内置 v14 提取历史 v10 和 159 个新增主机，
其中有[上一版的 126 个主机](RULE_SOURCES_V10_V11.md)和下表的 33 个。
完整镜像有 322 个服务、1,065 个不同主机名、1,377 条主机条件及 66 条 DNS 端点条件，合计 1,443 条。
本页保留 v12 的历史审核事实。当前签名更新为 [v15](RULE_SOURCES_V14_V15.md)，可按
[复现命令](RULE_SOURCES.md#reproduce-v9-through-v15)重建历史镜像。[恢复内置规则](OPENWRT.md#optional-rule-updates)
后生效的是设备当前内置版本，r19 对应 v14。

## 逐项依据

2027 年 1 月 2 日核对产品文档、官方下载链接或主站标题，并逐个验证 TCP 443 的 TLS
证书链和主机名。表中 TLS 版本为当次协商结果，规则不限制握手版本。
证书只能证明服务器身份，无法证明域名由某个应用独占。

### 会议和同步服务

前 19 个主机均由[腾讯会议防火墙配置说明][tencent]逐项列出。仅收录表内的具体主机，
不扩展到腾讯、QQ 或会议服务的整个父域，也不按共享媒体 IP 归属。

| 规则 ID | 服务及 ID | 精确主机名 | 用途与来源 | TLS |
| ---: | --- | --- | --- | --- |
| 160001 | 腾讯会议 1061 | `conn.wemeet.tencent.com` | [信令接入][tencent] | 1.3 |
| 160002 | 腾讯会议 1061 | `updatecdn.meeting.qq.com` | [更新下载][tencent] | 1.3 |
| 160003 | 腾讯会议 1061 | `updatecdnv6.meeting.qq.com` | [IPv6 更新资源][tencent] | 1.3 |
| 160004 | 腾讯会议 1061 | `recordvideo.meeting.tencent.com` | [会议录制][tencent] | 1.3 |
| 160005 | 腾讯会议 1061 | `ws-mercury.meeting.tencent.com` | [会议接入][tencent] | 1.3 |
| 160006 | 腾讯会议 1061 | `api.meeting.qq.com` | [开放平台 API][tencent] | 1.2 |
| 160007 | 腾讯会议 1061 | `source.meeting.qq.com` | [客户端资源][tencent] | 1.3 |
| 160008 | 腾讯会议 1061 | `recordimg.meeting.tencent.com` | [会议图片][tencent] | 1.3 |
| 160009 | 腾讯会议 1061 | `wsactivity.meeting.tencent.com` | [活动接入][tencent] | 1.3 |
| 160010 | 腾讯会议 1061 | `offlineproc.meeting.tencent.com` | [离线处理资源][tencent] | 1.3 |
| 160011 | 腾讯会议 1061 | `imimage.meeting.tencent.com` | [消息图片资源][tencent] | 1.3 |
| 160012 | 腾讯会议 1061 | `mcp.meeting.tencent.com` | [MCP 接入][tencent] | 1.2 |
| 160013 | 腾讯会议 1061 | `cgi.corp.meeting.tencent.com` | [企业接入][tencent] | 1.3 |
| 160014 | 腾讯会议 1061 | `access-3d.meeting.tencent.com` | [媒体接入][tencent] | 1.3 |
| 160015 | 腾讯会议 1061 | `bizsetting.meeting.tencent.com` | [业务配置资源][tencent] | 1.3 |
| 160016 | 腾讯会议 1061 | `ws.wemeet.tencent.com` | [信令接入][tencent] | 1.3 |
| 160017 | 腾讯会议 1061 | `liveplay.wemeet.tencent.com` | [直播播放][tencent] | 1.3 |
| 160018 | 腾讯会议 1061 | `wx.api.wemeet.tencent.com` | [会议接入][tencent] | 1.2 |
| 160019 | 腾讯会议 1061 | `api.corp.wemeet.tencent.com` | [企业接入][tencent] | 1.3 |
| 160021 | Google Meet 1060 | `meet.turns.goog` | [个人用户媒体服务器 SNI][meet] | 1.3 |
| 160022 | OneDrive 1027 | `oneclient.sfx.ms` | [允许列表][onedrive]及[同步客户端更新][sync] | 1.3 |

[Google 网络配置文档第 3 步][meet]区分了个人用户和 Workspace 的媒体服务器。
`workspace.turns.goog` 的产品独占性证据不足，保留规则编号 160020 的空缺。
OneDrive 只认表中的客户端主机，不推断文件内容或租户身份。

### 客户端资源和产品站点

| 规则 ID | 服务及 ID | 精确主机名 | 用途与来源 | TLS |
| ---: | --- | --- | --- | --- |
| 160023 | QQ音乐 1063 | `dldir.y.qq.com` | [Windows 安装包](https://y.qq.com/download/download.html) | 1.2 |
| 160024 | Minecraft 1106 | `piston-meta.mojang.com` | [Java 版资源索引][mc] | 1.3 |
| 160025 | Minecraft 1106 | `piston-data.mojang.com` | [客户端与服务端分发][mc] | 1.3 |
| 160026 | Minecraft 1106 | `libraries.minecraft.net` | [Java 版依赖下载][mc] | 1.3 |
| 160027 | 斗鱼 1071 | `d.douyuba.cn` | [安卓安装包](https://www.douyu.com/client) | 1.3 |
| 160028 | 永劫无间 1169 | `d90.gdl.netease.com` | [启动器和补丁](https://www.yjwujian.cn/download/) | 1.2 |
| 160029 | 星战前夜 1280 | `ma79.gdl.netease.com` | [国服启动器](https://evepc.163.com/download/) | 1.2 |
| 160030 | 无畏契约 1108 | `valorant.secure.dyn.riotcdn.net` | [客户端下载](https://playvalorant.com/en-us/download/) | 1.3 |
| 160031 | 天涯明月刀 1295 | `wuxia.cdn.qq.com` | [定制安装器](https://wuxia.qq.com/download.shtml) | 1.3 |
| 160032 | 米游社 1316 | `miyoushe.com` | [官方社区入口](https://miyoushe.com/) | 1.3 |
| 160033 | 原神 1104 | `yuanshen.com` | [产品官网入口](https://yuanshen.com/) | 1.3 |
| 160034 | 绝区零 1165 | `juequling.com` | [产品官网入口](https://juequling.com/) | 1.2 |

[Minecraft 版本索引](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json)
指向 [26.4.1 发布清单][mc]。可复核 `assetIndex.url`、`downloads` 和 `libraries` 中的下载地址。
无畏契约主机在当日 03:16:53 UTC 首次握手超时，03:17:29 UTC 独立复测通过。
下载主机只按完整名称收录，不扩展到网易、腾讯或 Riot 的共享 CDN。

## 两份 OAF 样本的分类差异

按[本地样本统计口径](OAF_COVERAGE_AUDIT.md#oaf-样本)，每个分类内按应用 ID 去重，
同一 ID 可能有多行定义。下表只列汇总数据，差值为 Plus 减去固件样本的 ID 数量。

| 分类 | Manper v26.4.10 | Plus v26.9.7 兼容样本 | 差值 |
| --- | ---: | ---: | ---: |
| 视频 | 54 | 156 | +102 |
| 游戏 | 60 | 118 | +58 |
| 生活 | 28 | 66 | +38 |
| 下载 | 13 | 34 | +21 |
| 购物 | 30 | 40 | +10 |
| 常用网站 | 59 | 67 | +8 |
| 金融 | 20 | 27 | +7 |
| 教育 | 0 | 5 | +5 |
| 聊天 | 11 | 15 | +4 |
| 音乐 | 12 | 15 | +3 |
| 工具 | 3 | 3 | 0 |
| 招聘 | 14 | 13 | −1 |
| 合计 | 304 | 559 | +255 |

视频、游戏、生活三类合计相差 198 个 ID，占两份目录净差的约 78%。
这些数字反映两份离线目录的规模差异，无法推算 FlowLoom 少识别了多少连接或字节。
补充规则时应先按未识别字节量排序，再核实产品归属。视频优先查专用播放入口，
游戏区分客户端下载与实际对局，生活服务避开共享登录、支付、统计和广告接口。
应用归属需另用产品文档和可见连接核实，不导入样本中的原始匹配条件。

## 复核范围

[镜像复现测试](../engine/tests/update_test.py)检查内置镜像、历史版本、增量和累计更新的等价性。
[目录回放](../app/tests/catalog_replay.py)使用合成连接验证主机、端口和服务 ID，并保留共享域、
相似域名和旧版未命中的对照。真实识别率仍需以相同观察条件下的实际连接计算。

[tencent]: https://meeting.tencent.com/support/topic/1929/
[meet]: https://knowledge.workspace.google.com/admin/meet/prepare-your-network-for-meet-meetings-and-live-streams
[onedrive]: https://learn.microsoft.com/en-us/sharepoint/required-urls-and-ports
[sync]: https://learn.microsoft.com/en-us/sharepoint/sync-client-update-process
[mc]: https://piston-meta.mojang.com/v1/packages/9e644161ef390571bf01f72f722d6a428aedbbfd/26.4.1.json
