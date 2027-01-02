# v16 教育网镜像入口核对表

2027 年 1 月 2 日核对了以下两个主机。优麒麟的公告和发行版配置用于确认主机用途。
v16 保留 [v14 和 v15 的 59 个入口](RULE_SOURCES_V14_V15.md)，新增的两个入口
归入“教育网开源镜像站”（服务 2100）。清华保留 6 个入口，中科大保留 7 个，
服务 2100 共有 48 个，合计 61 个。

| 版本 | 服务 | 完整主机名 | TLS 规则 ID | HTTP 规则 ID | 核对来源 |
| --- | ---: | --- | ---: | ---: | --- |
| v16 | 2100 | `mirrors.dgut.edu.cn` | 200001 | 200002 | [优麒麟第 4 节，东莞理工学院](https://www.ubuntukylin.com/news/1673-cn.html)、[Arch Linux 镜像列表](https://github.com/archlinux/svntogit-packages/blob/c37b11c575b66385c1dbaddaa2a4586da4734fb3/trunk/mirrorlist#L96-L97) |
| v16 | 2100 | `mirrors.scau.edu.cn` | 200003 | 200004 | [优麒麟第 04 节，华南农业大学](https://www.ubuntukylin.com/news/1630-cn.html)、[华农 Linux 用户组 Ubuntu 配置](https://github.com/SCAULUG/mirrors_help/blob/6cca9d606baa5ba7d408f201ff6f5e0dc3c3bfae/source/ubuntu.rst) |

## 如何理解命中

- TCP/443 需要看到 TLS SNI。TCP/80 需要启用明文 HTTP 观察并看到 Host。
  两种条件都要求完整主机名精确匹配。三个镜像服务均关闭地址学习。
- 客户端发出请求后，即使站点重定向、限制校外访问或返回错误，也可能命中。
  域名证据无法证明镜像内容已成功下载，亦无法确认访问者所在的网络。
- 仅有 IP、主机名不可见或只观察到 UDP/443 时，以上条件均无法判定归属。
  保持未识别可以避免把共享 IP 上的其他服务计入镜像站。

[构建与复现](RULE_SOURCES.md#reproduce-v9-through-v16)可核对 v15 和 v16 的独立摘要。
r19 可从内置 v14 或签名 v15 [直接更新](OPENWRT.md#optional-rule-updates)到 v16。
恢复内置会切回 v14，并暂停自动更新。
