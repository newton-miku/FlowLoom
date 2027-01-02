# r21 应用目录与游戏下载分流

## 覆盖范围

| 版本 | 应用和服务 | 下载子项 | 分类 | 不同主机名 | 域名条件 | 端点条件 | FLR 字节 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| r20 签名 v18 | 323 | 0 | 27 | 1,216 | 1,693 | 74 | 114,288 |
| r21 内置 v19 | 1,701 | 26 | 40 | 4,287 | 7,886 | 74 | 488,513 |
| r21 签名 v20 | 1,701 | 26 | 40 | 6,116 | 9,905 | 74 | 640,002 |

[新增清单](../engine/rules/sources-v19.tsv)按编号 3001–4378 列出 1,378 个新增应用或服务、
主域名和来源。包括客户端、网站、开发工具和在线服务。单个产品的别名、地区站和多个
接口合并在一个编号下。原有 323 个编号保留。下载项 5001–5026 不参与新增数。
同一主机的 HTTP/80 和 TLS/443 分计，严格子域与根域分计。v20 在 v19 上为 726 项
补充了 2,019 个条件。IP、协议和端口条件保持原样。

[目录检查](../engine/tests/catalog_test.py)对照名称、分类、编号、主域和协议，另做一次
保守去重。只保留主域最后两段，相同的合并，排除旧库已覆盖的域名后仍需达到
1,000 组。该检查会把不同的 `*.com.cn` 站点合并，只用来防止重复计数。
具体匹配条件以[内置目录](../engine/rules/services.json)和[更新清单](../engine/rules/update.json)
为准。按网站或 API 主机识别服务，不能据此断言是哪一个进程、用户或具体游戏在传输。

## 来源与选择

| 清单标记 | 固定来源 | 使用方式 |
| --- | --- | --- |
| `dlc` | [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community/tree/5d526cdba0b04c91c4324bf258c25025ac2dbae7/data) · [MIT](licenses/domain-list-community.txt) | 按文件名定位产品和主域。混合分类逐项选择，不导入正则表达式、关键词或整类目录。 |
| `2fa` | [2factorauth/twofactorauth](https://github.com/2factorauth/twofactorauth/tree/04cbdd2a85a47086890b6f939be5d3042ca4a822/entries) · [许可](licenses/twofactorauth.txt) | 产品名称、所属域和支持站点。按标记中的文件名在首字母目录查找 JSON。 |
| `clash` | [newton-miku/clash_rules](https://github.com/newton-miku/clash_rules/blob/48037ed9f8a4d3a37122850db9763e109a48e74a/rules/Game_dl.list) | 用户提供的分流参考。只选有明确归属的主机。 |
| `cache` | [uklans/cache-domains](https://github.com/uklans/cache-domains/tree/f7d6206f4769d6bf0274b5ad79e6bebda7753b17) · [MIT](licenses/cache-domains.txt) | 核对下载及缓存主机。 |
| `top` | [Cisco Umbrella Popularity List](https://s3-us-west-1.amazonaws.com/umbrella-static/index.html) | 2027-01-02 的公开主机快照，用于选择常用服务和已知产品的具体主机。 |
| `vendor` | [搜狗输入法](https://shurufa.sogou.com/) | 官方产品入口。 |

快照 ZIP 的 SHA-256 为 `0120cbc529aeed601ad25f1de1312cf99f6e42eacbb15be036dc090454257427`。
只引用选定主机，仓库不分发原始排行。来源列指向服务身份的依据，附加的 `www`、
API、登录、软件分发等主机还会参考产品入口和公开快照。已确定为独立服务的子域
优先于同厂商的其他服务。默认精确匹配。未把用户的设备明细、个人访问域名或
供应商私有特征库作为公开数据源。图标单独安装，详见[图标说明](ICONS.md)。

## 普通连接与下载更新

在 LuCI 的**规则与诊断**中按“游戏下载”分类或搜索编号。安装可选的
`flowloom-policy` 后，在**线路与分流 → 基础配置器 → 游戏分流**展开两列，
分别选择普通连接、下载更新使用的 WAN 或线路组。生成策略仅更新草稿，应用前检查
LAN、WAN、网关、静态规则和默认组。已有高级配置可只添加需要的 `service` 行，
避免用基础配置器重建其他规则。各项默认不指定，不会自动接管线路。

| 普通服务 | 下载项 | 例子 |
| --- | --- | --- |
| Steam 1039 | 5001 | `store.steampowered.com`、`cm.steampowered.com` 属普通连接，`dl.steam.clngaa.com`、SteamPipe 和 `*.steamcontent.com` 属内容分发 |
| WeGame 3342 | 5002 | 登录、保活与网页资源保留普通归属，`dir-update.wegame.com.cn` 单列为更新入口 |
| 腾讯公共游戏下载 | 5026 | `gamedl.qq.com`、`downloadtpt.gamedl.qq.com` 可单独选择，无法从主机名确认具体游戏 |
| Epic Games 1040、暴雪战网 1041 | 5003、5004 | Epic 下载节点、暴雪和网易国服分发节点 |
| 育碧 3001、EA app 3002 | 5005、5006 | 选定的 Uplay、Ubisoft Connect、EA 分发和更新主机 |
| PlayStation 1098、Xbox 1099、任天堂 1100 | 5007–5009 | 游戏分发域和选定的资源主机 |
| Minecraft 1106、GOG 3017、Rockstar 3018、Bethesda 3021 | 5010–5013 | 资源、游戏文件和补丁 |
| Riot 3824、英雄联盟 1102、无畏契约 1108、英雄联盟手游 1285 | 5014–5017 | 客户端与各游戏的独立分发主机 |
| 流放之路 1266、最终幻想14 1278、永劫无间 1169、星战前夜 1280 | 5018–5021 | 游戏补丁和资源 |
| 梦幻西游 1291、逆水寒 1298、新倩女幽魂 1300、SWTOR 3839 | 5022–5025 | 游戏补丁和资源 |

[完整边界表](../engine/tools/game_downloads.py)参考
[平台分发清单](https://github.com/v2fly/domain-list-community/blob/5d526cdba0b04c91c4324bf258c25025ac2dbae7/data/category-game-platforms-download)、
[旧版依据](RULE_SOURCES_V18.md)、缓存清单与公开主机。Steam 商店、社区、头像、
独立直播和视频主机均保留原归属。部分 Steam 内容缓存也可能承载直播。
`pin-river.data.ea.com` 保留 EA 普通归属，`szbdyd.com` 保持未知。
`cdn.ubi.com` 下也有普通资源，仅将确认的下载节点单独归类。匹配顺序为精确主机、
最长严格子域。只有内置表中已确认、双协议齐全的下载主机可以覆盖其平台的普通
子域规则。更新清单不能新增跨服务例外。

[WeGame 官网](https://www.wegame.com.cn/home/)的[公开客户端配置](https://wegame.gtimg.com/bin_res/ossjson/wegame_home_configs.js)
同时使用腾讯共享主机。只在开启 HTTP 采样且首条有效 GET 有匹配安装包路径时，
对 `dldir1.qq.com/tgc/wegame/miniloader/WeGameMiniLoader.*.exe` 和
`down.qq.com/wg/wegamemac/distribution/…/*.dmg` 追加识别，路径不进普通明细，
共享地址不参与学习。这个补充判断属于 r21 守护进程，未计入域名条件数。
HTTPS 隐藏路径时无法做此判断。`wegame.gtimg.com` 混用网页素材和部分安装包，
按普通资源识别并禁止地址学习。仅凭更新入口不能保证命中后续的所有文件流。

## 选线限制与验证

普通与下载服务分别允许学习，需要管理员显式开启单接口观察及地址学习。
学习仅用于同一客户端 IPv4、目标 IPv4、协议和端口的后续新连接，最多 60 秒。
初次连接仍按已有策略选路，长连接不中途切线。观察到同一键上有不同服务或证据
不足时撤销学习，冲突窗口内不重新绑定。在观察到冲突前，共享 IP 仍有误选风险。
明确静态规则优先于学习。未识别的对局 UDP、QUIC、ECH、被硬件卸载绕过的流量
或无主机名的连接，不会仅根据平台名称获得线路。下载标签也不能判断 CDN 的地域。
详见[策略与隔离测试](../policy/README.md)。

按[复现说明](RULE_SOURCES.md#reproduce-v9-through-v20)重建并回放。服务编号、
域名归属、端口、跨服务例外、旧版摘要及学习冲突都有独立测试。
这些是合成输入和隔离网络测试，实际流量识别率需要独立标注样本。
