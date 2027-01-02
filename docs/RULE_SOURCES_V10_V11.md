# FlowLoom v10 和 v11 新增主机来源

下表列出相对 v9 新增的全部 **260 个精确主机名**，每个主机只匹配 TCP 443
上的 TLS SNI。版本列标明首次收录的镜像。来源为产品页面、页面跳转和引用的资源，
只能说明该连接访问了相应服务，无法据此确认本机进程或游戏对局。

- [内置 v10](../engine/rules/services.json) 保留 v9 全部条件，增加 134 个主机。
  其中 133 个分属新增服务，另一个沿用原神的服务 ID 1104。
- [累计构建输入](../engine/rules/update.json)的前 126 项来自 v11，覆盖其中 83 个服务。
  路由器下载的是[签名清单](../rulesets/stable/manifest)指定的完整 FLR 镜像。
  v11 同时包含表中的 v10 和 v11 条目。
- [镜像大小、校验值与复现命令](RULE_SOURCES.md#reproduce-v10-through-v12)和
  [升级与恢复内置说明](OPENWRT.md#optional-rule-updates)可用于复核。

## 逐项来源

| 服务 ID | 服务 | 分类 | 主机 | 版本 | 来源 |
|---:|---|---|---|---|---|
| 1104 | 原神 | 游戏 | `www.yuanshen.com` | v10 | https://www.yuanshen.com/ |
| 1186 | Soul | 社交 | `home.soulapp.cn` | v10 | https://www.soulapp.cn/ |
| 1186 | Soul | 社交 | `www.soulapp.cn` | v11 | https://www.soulapp.cn/ |
| 1187 | 探探 | 社交 | `tantanapp.com` | v10 | https://tantanapp.com/ |
| 1188 | 陌陌 | 社交 | `web.immomo.com` | v10 | https://www.immomo.com/ |
| 1188 | 陌陌 | 社交 | `live-api.immomo.com` | v11 | https://www.immomo.com/ |
| 1188 | 陌陌 | 社交 | `www.immomo.com` | v11 | https://www.immomo.com/ |
| 1188 | 陌陌 | 社交 | `download.immomo.com` | v11 | https://www.immomo.com/ |
| 1189 | 脉脉 | 社交 | `maimai.cn` | v10 | https://maimai.cn/ |
| 1190 | 语雀 | 办公 | `www.yuque.com` | v10 | https://www.yuque.com/ |
| 1190 | 语雀 | 办公 | `cdn.yuque.com` | v11 | https://www.yuque.com/ |
| 1191 | 石墨文档 | 办公 | `ws.shimo.im` | v10 | https://shimo.im/ |
| 1191 | 石墨文档 | 办公 | `uploader.shimo.im` | v11 | https://shimo.im/ |
| 1191 | 石墨文档 | 办公 | `shimo.im` | v11 | https://shimo.im/ |
| 1192 | monday.com | 办公 | `monday.com` | v10 | https://monday.com/ |
| 1193 | Trello | 办公 | `trello.com` | v10 | https://trello.com/ |
| 1194 | Asana | 办公 | `app.asana.com` | v10 | https://asana.com/ |
| 1194 | Asana | 办公 | `asana.com` | v11 | https://asana.com/ |
| 1195 | 腾讯元宝 | AI | `yuanbao.tencent.com` | v10 | https://yuanbao.tencent.com/ |
| 1195 | 腾讯元宝 | AI | `static.yuanbao.tencent.com` | v11 | https://yuanbao.tencent.com/ |
| 1196 | ima | AI | `ima.qq.com` | v10 | https://ima.qq.com/ |
| 1197 | 可灵AI | AI | `klingai.com` | v10 | https://klingai.com/ |
| 1197 | 可灵AI | AI | `klingai.kuaishou.com` | v11 | https://klingai.kuaishou.com/ |
| 1197 | 可灵AI | AI | `p2-kling.klingai.com` | v11 | https://klingai.com/ |
| 1197 | 可灵AI | AI | `p4-kling.klingai.com` | v11 | https://klingai.com/ |
| 1197 | 可灵AI | AI | `s15-kling.klingai.com` | v11 | https://klingai.com/ |
| 1198 | 腾讯混元 | AI | `api.hunyuan.tencent.com` | v10 | https://hunyuan.tencent.com/ |
| 1198 | 腾讯混元 | AI | `hunyuan.tencent.com` | v11 | https://hunyuan.tencent.com/ |
| 1199 | 百度文心助手 | AI | `chat.baidu.com` | v10 | https://yiyan.baidu.com/ |
| 1199 | 百度文心助手 | AI | `yiyan.baidu.com` | v11 | https://yiyan.baidu.com/ |
| 1200 | 智谱清言 | AI | `chatglm.cn` | v10 | https://chatglm.cn/ |
| 1200 | 智谱清言 | AI | `original.chatglm.cn` | v11 | https://chatglm.cn/ |
| 1201 | 学信网 | 教育 | `my.chsi.com.cn` | v10 | https://www.chsi.com.cn/ |
| 1201 | 学信网 | 教育 | `www.chsi.com.cn` | v11 | https://www.chsi.com.cn/ |
| 1201 | 学信网 | 教育 | `xjxl.chsi.com.cn` | v11 | https://www.chsi.com.cn/ |
| 1202 | 研招网 | 教育 | `yz.chsi.com.cn` | v10 | https://yz.chsi.com.cn/ |
| 1203 | 中国大学MOOC | 教育 | `mooc.study.163.com` | v10 | https://www.icourse163.org/ |
| 1203 | 中国大学MOOC | 教育 | `www.icourse163.org` | v11 | https://www.icourse163.org/ |
| 1204 | 学堂在线 | 教育 | `www.xuetangx.com` | v10 | https://www.xuetangx.com/ |
| 1204 | 学堂在线 | 教育 | `static-cdn.xuetangx.com` | v11 | https://www.xuetangx.com/ |
| 1204 | 学堂在线 | 教育 | `storagecdn.xuetangx.com` | v11 | https://www.xuetangx.com/ |
| 1205 | 超星 | 教育 | `pc.chaoxing.com` | v10 | https://www.chaoxing.com/ |
| 1205 | 超星 | 教育 | `www.chaoxing.com` | v11 | https://www.chaoxing.com/ |
| 1206 | 作业帮 | 教育 | `www.zuoyebang.com` | v10 | https://www.zuoyebang.com/ |
| 1207 | 猿辅导 | 教育 | `www.yuanfudao.com` | v10 | https://www.yuanfudao.com/ |
| 1208 | 智慧树 | 教育 | `smartcourse.zhihuishu.com` | v10 | https://www.zhihuishu.com/ |
| 1208 | 智慧树 | 教育 | `www.zhihuishu.com` | v11 | https://www.zhihuishu.com/ |
| 1208 | 智慧树 | 教育 | `assets.zhihuishu.com` | v11 | https://www.zhihuishu.com/ |
| 1208 | 智慧树 | 教育 | `file.zhihuishu.com` | v11 | https://www.zhihuishu.com/ |
| 1209 | 前程无忧 | 生活 | `jobs.51job.com` | v10 | https://www.51job.com/ |
| 1209 | 前程无忧 | 生活 | `jianli.51job.com` | v11 | https://www.51job.com/ |
| 1209 | 前程无忧 | 生活 | `m.51job.com` | v11 | https://www.51job.com/ |
| 1209 | 前程无忧 | 生活 | `www.51job.com` | v11 | https://www.51job.com/ |
| 1210 | 猎聘 | 生活 | `m.liepin.com` | v10 | https://www.liepin.com/ |
| 1210 | 猎聘 | 生活 | `www.liepin.com` | v11 | https://www.liepin.com/ |
| 1211 | 应届生求职 | 生活 | `m.yingjiesheng.com` | v10 | https://www.yingjiesheng.com/ |
| 1211 | 应届生求职 | 生活 | `www.yingjiesheng.com` | v11 | https://www.yingjiesheng.com/ |
| 1212 | 看准网 | 生活 | `www.kanzhun.com` | v10 | https://www.kanzhun.com/ |
| 1213 | CSDN | 开发者 | `web-api.csdn.net` | v10 | https://www.csdn.net/ |
| 1213 | CSDN | 开发者 | `blog.csdn.net` | v11 | https://www.csdn.net/ |
| 1213 | CSDN | 开发者 | `www.csdn.net` | v11 | https://www.csdn.net/ |
| 1213 | CSDN | 开发者 | `download.csdn.net` | v11 | https://www.csdn.net/ |
| 1214 | 博客园 | 开发者 | `www.cnblogs.com` | v10 | https://www.cnblogs.com/ |
| 1214 | 博客园 | 开发者 | `assets.cnblogs.com` | v11 | https://www.cnblogs.com/ |
| 1215 | SegmentFault | 开发者 | `segmentfault.com` | v10 | https://segmentfault.com/ |
| 1215 | SegmentFault | 开发者 | `static.segmentfault.com` | v11 | https://segmentfault.com/ |
| 1216 | Codeberg | 开发者 | `codeberg.org` | v10 | https://codeberg.org/ |
| 1216 | Codeberg | 开发者 | `docs.codeberg.org` | v11 | https://codeberg.org/ |
| 1217 | Postman | 开发者 | `www.postman.com` | v10 | https://www.postman.com/ |
| 1217 | Postman | 开发者 | `learning.postman.com` | v11 | https://www.postman.com/ |
| 1218 | Vercel | 开发者 | `vercel.com` | v10 | https://vercel.com/ |
| 1218 | Vercel | 开发者 | `assets.vercel.com` | v11 | https://vercel.com/ |
| 1219 | Netlify | 开发者 | `app.netlify.com` | v10 | https://www.netlify.com/ |
| 1219 | Netlify | 开发者 | `www.netlify.com` | v11 | https://www.netlify.com/ |
| 1219 | Netlify | 开发者 | `developers.netlify.com` | v11 | https://www.netlify.com/ |
| 1219 | Netlify | 开发者 | `docs.netlify.com` | v11 | https://www.netlify.com/ |
| 1220 | Replit | 开发者 | `replit.com` | v10 | https://replit.com/ |
| 1220 | Replit | 开发者 | `cdn.replit.com` | v11 | https://replit.com/ |
| 1220 | Replit | 开发者 | `docs.replit.com` | v11 | https://replit.com/ |
| 1221 | TeamViewer | 软件 | `web.teamviewer.com` | v10 | https://www.teamviewer.com/en/download/ |
| 1221 | TeamViewer | 软件 | `www.teamviewer.com` | v11 | https://www.teamviewer.com/en/download/ |
| 1221 | TeamViewer | 软件 | `download.teamviewer.com` | v11 | https://www.teamviewer.com/en/download/ |
| 1222 | 向日葵 | 软件 | `console.sunlogin.oray.com` | v10 | https://sunlogin.oray.com/ |
| 1222 | 向日葵 | 软件 | `sunlogin.oray.com` | v11 | https://sunlogin.oray.com/ |
| 1223 | ToDesk | 软件 | `console.todesk.com` | v10 | https://www.todesk.com/ |
| 1223 | ToDesk | 软件 | `enterprise.todesk.com` | v11 | https://www.todesk.com/ |
| 1223 | ToDesk | 软件 | `www.todesk.com` | v11 | https://www.todesk.com/ |
| 1224 | RustDesk | 软件 | `rustdesk.com` | v10 | https://rustdesk.com/ |
| 1225 | Splashtop | 软件 | `www.splashtop.com` | v10 | https://www.splashtop.com/ |
| 1226 | 腾讯微云 | 存储 | `user.weiyun.com` | v10 | https://www.weiyun.com/ |
| 1226 | 腾讯微云 | 存储 | `www.weiyun.com` | v11 | https://www.weiyun.com/ |
| 1226 | 腾讯微云 | 存储 | `img.weiyun.com` | v11 | https://www.weiyun.com/ |
| 1227 | 坚果云 | 存储 | `workspace.jianguoyun.com` | v10 | https://www.jianguoyun.com/ |
| 1227 | 坚果云 | 存储 | `www.jianguoyun.com` | v11 | https://www.jianguoyun.com/ |
| 1227 | 坚果云 | 存储 | `help.jianguoyun.com` | v11 | https://www.jianguoyun.com/ |
| 1228 | 蓝奏云 | 存储 | `up.woozooo.com` | v10 | https://www.lanzou.com/ |
| 1228 | 蓝奏云 | 存储 | `www.lanzou.com` | v11 | https://www.lanzou.com/ |
| 1229 | 115生活 | 存储 | `115.com` | v10 | https://115.com/ |
| 1229 | 115生活 | 存储 | `down.115.com` | v11 | https://115.com/ |
| 1229 | 115生活 | 存储 | `pc.115.com` | v11 | https://115.com/ |
| 1229 | 115生活 | 存储 | `cdnres.115.com` | v11 | https://115.com/ |
| 1230 | 123云盘 | 存储 | `www.123pan.com` | v10 | https://www.123pan.com/ |
| 1230 | 123云盘 | 存储 | `statics.123pan.com` | v11 | https://www.123pan.com/ |
| 1231 | 迅雷 | 存储 | `pan.xunlei.com` | v10 | https://pan.xunlei.com/ |
| 1231 | 迅雷 | 存储 | `xlpan.xunlei.com` | v11 | https://www.xunlei.com/ |
| 1231 | 迅雷 | 存储 | `open.xunlei.com` | v11 | https://www.xunlei.com/ |
| 1231 | 迅雷 | 存储 | `www.xunlei.com` | v11 | https://www.xunlei.com/ |
| 1231 | 迅雷 | 存储 | `pc.xunlei.com` | v11 | https://www.xunlei.com/ |
| 1231 | 迅雷 | 存储 | `static-pan.xunlei.com` | v11 | https://pan.xunlei.com/ |
| 1232 | MEGA | 存储 | `mega.nz` | v10 | https://mega.io/ |
| 1232 | MEGA | 存储 | `mega.io` | v11 | https://mega.io/ |
| 1233 | 硅基流动 | AI | `cloud.siliconflow.cn` | v10 | https://siliconflow.cn/ |
| 1233 | 硅基流动 | AI | `www.siliconflow.cn` | v11 | https://siliconflow.cn/ |
| 1234 | Manus | AI | `api.manus.im` | v10 | https://manus.im/ |
| 1234 | Manus | AI | `manus.im` | v11 | https://manus.im/ |
| 1234 | Manus | AI | `download.manus.im` | v11 | https://manus.im/ |
| 1235 | Apifox | 开发者 | `app.apifox.com` | v10 | https://apifox.com/ |
| 1235 | Apifox | 开发者 | `apifox.com` | v11 | https://apifox.com/ |
| 1235 | Apifox | 开发者 | `cdn.apifox.com` | v11 | https://apifox.com/ |
| 1235 | Apifox | 开发者 | `docs.apifox.com` | v11 | https://apifox.com/ |
| 1236 | ProcessOn | 办公 | `smart.processon.com` | v10 | https://processon.com/ |
| 1236 | ProcessOn | 办公 | `www.processon.com` | v11 | https://processon.com/ |
| 1236 | ProcessOn | 办公 | `pocdn.processon.com` | v11 | https://processon.com/ |
| 1237 | boardmix | 办公 | `boardmix.cn` | v10 | https://boardmix.cn/ |
| 1237 | boardmix | 办公 | `cms.boardmix.cn` | v11 | https://boardmix.cn/ |
| 1238 | Miro | 办公 | `miro.com` | v10 | https://miro.com/ |
| 1238 | Miro | 办公 | `developers.miro.com` | v11 | https://miro.com/ |
| 1239 | Linear | 办公 | `client-api.linear.app` | v10 | https://linear.app/ |
| 1239 | Linear | 办公 | `linear.app` | v11 | https://linear.app/ |
| 1239 | Linear | 办公 | `static.linear.app` | v11 | https://linear.app/ |
| 1240 | JSFiddle | 开发者 | `mcp.jsfiddle.net` | v10 | https://jsfiddle.net/ |
| 1240 | JSFiddle | 开发者 | `jsfiddle.net` | v11 | https://jsfiddle.net/ |
| 1241 | Render | 开发者 | `dashboard.render.com` | v10 | https://render.com/ |
| 1241 | Render | 开发者 | `render.com` | v11 | https://render.com/ |
| 1241 | Render | 开发者 | `docs.render.com` | v11 | https://render.com/ |
| 1242 | Railway | 开发者 | `railway.com` | v10 | https://railway.app/ |
| 1243 | Fly.io | 开发者 | `fly.io` | v10 | https://fly.io/ |
| 1243 | Fly.io | 开发者 | `docs.fly.io` | v11 | https://fly.io/ |
| 1244 | Parsec | 软件 | `dash.parsec.app` | v10 | https://parsec.app/ |
| 1244 | Parsec | 软件 | `parsec.app` | v11 | https://parsec.app/ |
| 1245 | DWService | 软件 | `www.dwservice.net` | v10 | https://dwservice.net/ |
| 1246 | Box | 存储 | `cloud.app.box.com` | v10 | https://box.com/ |
| 1246 | Box | 存储 | `www.box.com` | v11 | https://box.com/ |
| 1246 | Box | 存储 | `developer.box.com` | v11 | https://box.com/ |
| 1247 | MediaFire | 存储 | `www.mediafire.com` | v10 | https://mediafire.com/ |
| 1247 | MediaFire | 存储 | `static.mediafire.com` | v11 | https://mediafire.com/ |
| 1248 | Sync.com | 存储 | `cp.sync.com` | v10 | https://sync.com/ |
| 1248 | Sync.com | 存储 | `www.sync.com` | v11 | https://sync.com/ |
| 1249 | 酷安 | 软件 | `m.coolapk.com` | v10 | https://coolapk.com/ |
| 1249 | 酷安 | 软件 | `coolapk.com` | v11 | https://coolapk.com/ |
| 1249 | 酷安 | 软件 | `dl.coolapk.com` | v11 | https://coolapk.com/ |
| 1249 | 酷安 | 软件 | `developer.coolapk.com` | v11 | https://coolapk.com/ |
| 1249 | 酷安 | 软件 | `static.coolapk.com` | v11 | https://coolapk.com/ |
| 1250 | 明日方舟 | 游戏 | `ak.hypergryph.com` | v10 | https://ak.hypergryph.com/ |
| 1250 | 明日方舟 | 游戏 | `www.arknights.global` | v11 | https://www.arknights.global/ |
| 1251 | 明日方舟：终末地 | 游戏 | `endfield.gryphline.com` | v10 | https://endfield.gryphline.com/ |
| 1251 | 明日方舟：终末地 | 游戏 | `endfield.hypergryph.com` | v11 | https://endfield.hypergryph.com/ |
| 1252 | 鸣潮 | 游戏 | `mc.kurogames.com` | v10 | https://mc.kurogames.com/main |
| 1252 | 鸣潮 | 游戏 | `wutheringwaves.kurogames.com` | v11 | https://wutheringwaves.kurogames.com/ |
| 1253 | 蔚蓝档案 | 游戏 | `www.bluearchive-cn.com` | v10 | https://www.bluearchive-cn.com/ |
| 1253 | 蔚蓝档案 | 游戏 | `www.bluearchive.jp` | v11 | https://www.bluearchive.jp/ |
| 1254 | 冒险岛 | 游戏 | `maplestory.nexon.com` | v10 | https://maplestory.nexon.com/ |
| 1255 | 碧蓝幻想 | 游戏 | `game.granbluefantasy.jp` | v10 | https://game.granbluefantasy.jp/ |
| 1256 | 公主连结Re:Dive | 游戏 | `priconne-redive.jp` | v10 | https://priconne-redive.jp/ |
| 1257 | 赛马娘 | 游戏 | `umamusume.jp` | v10 | https://umamusume.jp/ |
| 1258 | 碧蓝航线 | 游戏 | `blhx.biligame.com` | v10 | https://blhx.biligame.com/ |
| 1258 | 碧蓝航线 | 游戏 | `www.azurlane.jp` | v11 | https://www.azurlane.jp/ |
| 1259 | 崩坏3 | 游戏 | `honkaiimpact3.hoyoverse.com` | v10 | https://honkaiimpact3.hoyoverse.com/ |
| 1259 | 崩坏3 | 游戏 | `www.bh3.com` | v11 | https://www.bh3.com/index.html |
| 1260 | 未定事件簿 | 游戏 | `tot.hoyoverse.com` | v10 | https://tot.hoyoverse.com/ |
| 1260 | 未定事件簿 | 游戏 | `wd.mihoyo.com` | v11 | https://wd.mihoyo.com/ |
| 1261 | 魔兽世界 | 游戏 | `worldofwarcraft.blizzard.com` | v10 | https://worldofwarcraft.blizzard.com/ |
| 1261 | 魔兽世界 | 游戏 | `wow.blizzard.cn` | v11 | https://wow.blizzard.cn/ |
| 1262 | 暗黑破坏神IV | 游戏 | `d4.blizzard.cn` | v10 | https://d4.blizzard.cn/ |
| 1262 | 暗黑破坏神IV | 游戏 | `diablo4.blizzard.com` | v11 | https://diablo4.blizzard.com/ |
| 1263 | 炉石传说 | 游戏 | `hearthstone.blizzard.com` | v10 | https://hearthstone.blizzard.com/ |
| 1263 | 炉石传说 | 游戏 | `hs.blizzard.cn` | v11 | https://hs.blizzard.cn/ |
| 1264 | 守望先锋 | 游戏 | `overwatch.blizzard.com` | v10 | https://overwatch.blizzard.com/ |
| 1264 | 守望先锋 | 游戏 | `ow.blizzard.cn` | v11 | https://ow.blizzard.cn/ |
| 1265 | 星际战甲 | 游戏 | `wf.qq.com` | v10 | https://wf.qq.com/ |
| 1265 | 星际战甲 | 游戏 | `www.warframe.com` | v11 | https://www.warframe.com/ |
| 1265 | 星际战甲 | 游戏 | `content.warframe.com` | v11 | https://www.warframe.com/en/download |
| 1266 | 流放之路 | 游戏 | `poe.qq.com` | v10 | https://poe.qq.com/ |
| 1266 | 流放之路 | 游戏 | `www.pathofexile.com` | v11 | https://www.pathofexile.com/ |
| 1267 | 无限暖暖 | 游戏 | `infinitynikki.infoldgames.com` | v10 | https://infinitynikki.infoldgames.com/ |
| 1267 | 无限暖暖 | 游戏 | `infinitynikki.nuanpaper.com` | v11 | https://infinitynikki.nuanpaper.com/ |
| 1268 | 恋与深空 | 游戏 | `loveanddeepspace.infoldgames.com` | v10 | https://loveanddeepspace.infoldgames.com/ |
| 1269 | 重返未来：1999 | 游戏 | `re1999.bluepoch.com` | v10 | https://re1999.bluepoch.com/ |
| 1270 | 少女前线2：追放 | 游戏 | `gf2.sunborngame.com` | v10 | https://gf2.sunborngame.com/ |
| 1270 | 少女前线2：追放 | 游戏 | `gf2exilium.sunborngame.com` | v11 | https://gf2exilium.sunborngame.com/ |
| 1271 | 魔灵召唤 | 游戏 | `summonerswar.com` | v10 | https://summonerswar.com/ |
| 1272 | 使命召唤 | 游戏 | `www.callofduty.com` | v10 | https://www.callofduty.com/ |
| 1273 | 绝地求生 | 游戏 | `pubg.com` | v10 | https://pubg.com/ |
| 1273 | 绝地求生 | 游戏 | `pubg.qq.com` | v11 | https://pubg.qq.com/ |
| 1274 | 宝可梦大集结 | 游戏 | `unite.pokemon.com` | v10 | https://unite.pokemon.com/ |
| 1275 | Pokémon GO | 游戏 | `pokemongo.com` | v10 | https://pokemongolive.com/ |
| 1275 | Pokémon GO | 游戏 | `pokemongolive.com` | v11 | https://pokemongolive.com/ |
| 1276 | Dota 2 | 游戏 | `www.dota2.com` | v10 | https://www.dota2.com/ |
| 1276 | Dota 2 | 游戏 | `www.dota2.com.cn` | v11 | https://www.dota2.com.cn/ |
| 1277 | 反恐精英 | 游戏 | `www.counter-strike.net` | v10 | https://www.counter-strike.net/cs2 |
| 1277 | 反恐精英 | 游戏 | `www.csgo.com.cn` | v11 | https://www.csgo.com.cn/ |
| 1278 | 最终幻想14 | 游戏 | `ff.web.sdo.com` | v10 | https://ff.web.sdo.com/web8/index.html |
| 1278 | 最终幻想14 | 游戏 | `na.finalfantasyxiv.com` | v11 | https://na.finalfantasyxiv.com/ |
| 1279 | 失落的方舟 | 游戏 | `www.playlostark.com` | v10 | https://www.playlostark.com/ |
| 1280 | 星战前夜 | 游戏 | `evepc.163.com` | v10 | https://evepc.163.com/ |
| 1280 | 星战前夜 | 游戏 | `www.eveonline.com` | v11 | https://www.eveonline.com/ |
| 1281 | 云顶之弈 | 游戏 | `teamfighttactics.leagueoflegends.com` | v10 | https://teamfighttactics.leagueoflegends.com/ |
| 1282 | Legends of Runeterra | 游戏 | `playruneterra.com` | v10 | https://playruneterra.com/ |
| 1283 | Monster Hunter Now | 游戏 | `monsterhunternow.com` | v10 | https://monsterhunternow.com/ |
| 1284 | 命运/冠位指定 | 游戏 | `fate-go.us` | v10 | https://fate-go.us/ |
| 1284 | 命运/冠位指定 | 游戏 | `fgo.biligame.com` | v11 | https://fgo.biligame.com/ |
| 1284 | 命运/冠位指定 | 游戏 | `www.fate-go.jp` | v11 | https://www.fate-go.jp/ |
| 1285 | 英雄联盟手游 | 游戏 | `lolm.qq.com` | v10 | https://lolm.qq.com/ |
| 1286 | QQ飞车 | 游戏 | `speed.qq.com` | v10 | https://speed.qq.com/ |
| 1287 | QQ炫舞 | 游戏 | `x5.qq.com` | v10 | https://x5.qq.com/ |
| 1288 | 使命召唤手游 | 游戏 | `codm.qq.com` | v10 | https://codm.qq.com/ |
| 1289 | 火影忍者手游 | 游戏 | `hyrz.qq.com` | v10 | https://hyrz.qq.com/ |
| 1290 | 剑网3 | 游戏 | `jx3.xoyo.com` | v10 | https://jx3.xoyo.com/ |
| 1291 | 梦幻西游 | 游戏 | `xyq.163.com` | v10 | https://xyq.163.com/ |
| 1291 | 梦幻西游 | 游戏 | `xyq.gdl.netease.com` | v11 | https://xyq.163.com/download/ |
| 1292 | 大话西游2 | 游戏 | `dh2.163.com` | v10 | https://dh2.163.com/ |
| 1293 | 率土之滨 | 游戏 | `stzb.163.com` | v10 | https://stzb.163.com/ |
| 1294 | 荒野行动 | 游戏 | `hy.163.com` | v10 | https://hy.163.com/ |
| 1295 | 天涯明月刀 | 游戏 | `wuxia.qq.com` | v10 | https://wuxia.qq.com/ |
| 1296 | 诛仙 | 游戏 | `zhuxian.wanmei.com` | v10 | https://zhuxian.wanmei.com/ |
| 1297 | 幻塔 | 游戏 | `ht.wanmei.com` | v10 | https://ht.wanmei.com/ |
| 1298 | 逆水寒 | 游戏 | `n.163.com` | v10 | https://n.163.com/ |
| 1298 | 逆水寒 | 游戏 | `nsh.gdl.netease.com` | v11 | https://n.163.com/download/ |
| 1298 | 逆水寒 | 游戏 | `nsh.gph.netease.com` | v11 | https://n.163.com/download/ |
| 1298 | 逆水寒 | 游戏 | `nshlite.gdl.netease.com` | v11 | https://n.163.com/download/ |
| 1298 | 逆水寒 | 游戏 | `nshlite.gph.netease.com` | v11 | https://n.163.com/download/ |
| 1299 | 战双帕弥什 | 游戏 | `pns.kurogames.com` | v10 | https://pns.kurogames.com/ |
| 1300 | 新倩女幽魂 | 游戏 | `xqn.163.com` | v10 | https://xqn.163.com/ |
| 1300 | 新倩女幽魂 | 游戏 | `qnupdate.gdl.netease.com` | v11 | https://xqn.163.com/download/ |
| 1301 | 燕云十六声 | 游戏 | `www.yysls.cn` | v10 | https://www.yysls.cn/ |
| 1302 | 穿越火线手游 | 游戏 | `cfm.qq.com` | v10 | https://cfm.qq.com/ |
| 1303 | 咪咕视频 | 视频 | `www.miguvideo.com` | v10 | https://www.miguvideo.com/ |
| 1303 | 咪咕视频 | 视频 | `pcdown.miguvideo.com` | v11 | https://www.miguvideo.com/ |
| 1304 | 搜狐视频 | 视频 | `m.tv.sohu.com` | v10 | https://tv.sohu.com/ |
| 1304 | 搜狐视频 | 视频 | `tv.sohu.com` | v11 | https://tv.sohu.com/ |
| 1305 | YY直播 | 视频 | `www.yy.com` | v10 | https://www.yy.com/ |
| 1306 | 花椒直播 | 视频 | `www.huajiao.com` | v10 | https://www.huajiao.com/ |
| 1306 | 花椒直播 | 视频 | `pclive.huajiao.com` | v11 | https://www.huajiao.com/ |
| 1307 | 映客直播 | 视频 | `www.inke.cn` | v10 | https://www.inke.cn/ |
| 1308 | 乐视视频 | 视频 | `movie.le.com` | v10 | https://www.le.com/ |
| 1308 | 乐视视频 | 视频 | `tv.le.com` | v11 | https://www.le.com/ |
| 1308 | 乐视视频 | 视频 | `www.le.com` | v11 | https://www.le.com/ |
| 1309 | PPTV聚力 | 视频 | `www.pptv.com` | v10 | https://www.pptv.com/ |
| 1310 | 风行视频 | 视频 | `m.fun.tv` | v10 | https://www.fun.tv/ |
| 1310 | 风行视频 | 视频 | `www.fun.tv` | v11 | https://www.fun.tv/ |
| 1311 | 猫耳FM | 音乐 | `fm.missevan.com` | v10 | https://www.missevan.com/ |
| 1311 | 猫耳FM | 音乐 | `www.missevan.com` | v11 | https://www.missevan.com/ |
| 1312 | 全民K歌 | 音乐 | `kg.qq.com` | v10 | https://kg.qq.com/ |
| 1313 | 快看漫画 | 社区 | `www.kuaikanmanhua.com` | v10 | https://www.kuaikanmanhua.com/ |
| 1314 | 腾讯动漫 | 社区 | `ac.qq.com` | v10 | https://ac.qq.com/ |
| 1314 | 腾讯动漫 | 社区 | `m.ac.qq.com` | v11 | https://ac.qq.com/ |
| 1315 | 网易大神 | 社区 | `ds.163.com` | v10 | https://ds.163.com/ |
| 1316 | 米游社 | 社区 | `www.miyoushe.com` | v10 | https://www.miyoushe.com/ |
| 1317 | 小黑盒 | 社区 | `xiaoheihe.cn` | v10 | https://xiaoheihe.cn/ |
| 1318 | 元梦之星 | 游戏 | `ymzx.qq.com` | v10 | https://ymzx.qq.com/ |

## 审阅决定

* `ld1.gdl.netease.com` 与 `ld2.gdl.netease.com` 未纳入。它们是共享数字下载节点，产品下载页不能证明独占归属。
* `passportapi.115.com` 未纳入。它是身份/账号 API，不能作为 115 产品流量的高置信应用证据。
* `tajs.qq.com` 及其子域和其他共享统计主机保持未知。微信已覆盖的严格子域仍归属微信。
* 对照 OAF 目录后，另行核实了四个主机。`www.yuanshen.com` 合并到现有原神服务，米游社、小黑盒、元梦之星使用新服务 ID。
* 这些规则依赖可见 TLS SNI。ECH、代理隧道、无握手流量和观察点绕过不会因增加目录项而自动恢复。
