# FlowLoom v13 主机规则来源

本版在 v12 基础上增加 18 条精确主机规则，覆盖 6 个已存在的服务。所有新增规则只在 TCP 443 的 TLS SNI 与完整主机名相同时命中，未开放子域通配，也未启用地址学习。规则可以识别连接使用的产品服务，不能单独证明具体进程或用户正在观看视频。

核验日期为 2027 年 1 月 2 日。来源仅记录公开产品页面和页面直接引用的公开脚本。主机证书用于确认 TLS 主机名，产品页面或脚本用于确认业务用途。构建和复现见[镜像与复现命令](RULE_SOURCES.md#reproduce-v9-through-v15)。本页保留 v13 的历史审核事实，当前签名更新为 [v15](RULE_SOURCES_V14_V15.md)。

| 规则 ID | 服务及 ID | 精确主机名 | 业务用途 | 公开来源 |
| ---: | --- | --- | --- | --- |
| 170001 | 斗鱼 1071 | `hw3.douyucdn2.cn` | 直播列表中的 FLV 播放地址 | [斗鱼官网][douyu] |
| 170002 | 斗鱼 1071 | `hwa.douyucdn2.cn` | 直播列表中的 FLV 播放地址 | [斗鱼官网][douyu] |
| 170003 | 腾讯视频 1014 | `h5vv6.video.qq.com` | 视频播放信息接口 | [腾讯视频页面][tencent-video]、[播放器脚本][tencent-player] |
| 170004 | 腾讯视频 1014 | `bkh5vv.video.qq.com` | 视频播放信息接口 | [腾讯视频页面][tencent-video]、[播放器脚本][tencent-player] |
| 170005 | 腾讯视频 1014 | `av.video.qq.com` | 视频播放信息接口 | [腾讯视频页面][tencent-video]、[播放器脚本][tencent-player] |
| 170006 | 腾讯视频 1014 | `dm.video.qq.com` | 弹幕分段接口 | [腾讯视频首页][tencent-home]、[频道脚本][tencent-channel] |
| 170007 | 腾讯视频 1014 | `node.video.qq.com` | 频道配置接口 | [腾讯视频首页][tencent-home]、[频道脚本][tencent-channel] |
| 170008 | 爱奇艺 1069 | `cache.video.iqiyi.com` | 播放调度 | [爱奇艺官网][iqiyi]、[播放器脚本][iqiyi-player] |
| 170009 | 爱奇艺 1069 | `retry-cache.video.iqiyi.com` | 播放调度重试 | [爱奇艺官网][iqiyi]、[播放器脚本][iqiyi-player] |
| 170010 | 爱奇艺 1069 | `access.if.iqiyi.com` | 播放调度兜底 | [爱奇艺官网][iqiyi]、[播放器脚本][iqiyi-player] |
| 170011 | 爱奇艺 1069 | `pcw-data.video.iqiyi.com` | 媒体地址调度 | [爱奇艺官网][iqiyi]、[播放器脚本][iqiyi-player] |
| 170012 | 爱奇艺 1069 | `cmts.iqiyi.com` | 弹幕数据与配置 | [爱奇艺官网][iqiyi]、[播放器脚本][iqiyi-player] |
| 170013 | 爱奇艺 1069 | `bar-i.iqiyi.com` | 弹幕控制与互动 | [爱奇艺官网][iqiyi]、[播放器脚本][iqiyi-player] |
| 170014 | 爱奇艺 1069 | `pcw-api.iqiyi.com` | 页面业务接口 | [爱奇艺官网][iqiyi]、[播放器脚本][iqiyi-player] |
| 170015 | 优酷 1070 | `api.youku.com` | 自定义播放器接口 | [优酷页面][youku]、[KPlayer 脚本][youku-player] |
| 170016 | 央视网 1141 | `api.live.cntv.cn` | 央视网直播配置 | [央视直播页][cntv]、[直播脚本][cntv-player] |
| 170017 | 咪咕视频 1303 | `webapi.miguvideo.com` | 默认播放信息接口 | [咪咕官网][migu]、[播放器脚本][migu-player] |
| 170018 | 咪咕视频 1303 | `vg.miguvideo.com` | 播放信息接口的 vg 分支 | [咪咕官网][migu]、[播放器脚本][migu-player] |

## 边界与负例

- `child.hw3.douyucdn2.cn`、`notcache.video.iqiyi.com` 和 `api.youku.com.invalid` 等相似名称不会命中。实现使用完整标签边界的精确匹配。
- 8443、80、UDP 443 以及 TLS SNI 缺失的连接不会因这些规则命中。规则只描述 TCP 443 的 TLS 主机名。
- 共享 CDN、登录、支付、广告、遥测、静态图片资源和仅在 HTTP 播放地址中出现的虎牙主机没有加入本版。
- `api.youku.com` 可能被其他站点嵌入播放器使用。它表示连接使用了优酷播放器接口，不能保证页面顶层一定是优酷。
- 咪咕脚本使用相对协议引用两个主机。公开页面通过 HTTPS 核验，因此本版只登记 TLS/443 规则。

## 兼容性

v13 从 v10 累计构建，保留 v9、v10、v11 和 v12 的历史镜像与回放断言。v10、v11、v12 目录均可作为 v13 的兼容基线。v11 到 v13 新增 51 条，v10 到 v13 新增 177 条。服务目录和应用元数据没有变化。

[douyu]: https://www.douyu.com/
[tencent-video]: https://v.qq.com/x/cover/mzc002000tqsinr/q4103gn01le.html
[tencent-player]: https://vfiles.gtimg.cn/tvideo2/uniplayer/0.1.3/core.js
[tencent-home]: https://v.qq.com/
[tencent-channel]: https://vfiles.gtimg.cn/tvideo2/channel-vue/assets/index-DlObb7Ak.js
[iqiyi]: https://www.iqiyi.com/
[iqiyi-player]: https://static.iqiyi.com/js/player_v3/pcweb.phm.v4.js
[youku]: https://www.youku.com/ku/webhome
[youku-player]: https://g.alicdn.com/kplayer/kuplayer/4.4.121-xmedia/index.js
[cntv]: https://tv.cctv.com/live/cctv1/
[cntv-player]: https://js.player.cntv.cn/creator/liveplayer.js
[migu]: https://www.miguvideo.com/
[migu-player]: https://www.miguvideo.com/mgs/player/prd/dist/dataFetcher.js
