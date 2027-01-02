# v17 公共 DNS 服务端点核对表

核验日期为 2027 年 1 月 2 日。v17 保留 v16 的 323 个服务、1,513 条主机条件和
66 条端点条件，新增 8 条 TCP/443 端点条件，共 1,587 条。规则匹配目标 IP、
传输协议和目标端口。命中表示连接指向服务商公开的解析端点，证据为
`endpoint`。**不能仅据此认定发起过 DoH 查询**，也无法确定请求路径、
查询名、客户端进程或租户。这些端点不参与地址学习。

| 规则 ID | 服务 ID | 服务 | 精确目标 IP |
| --- | --- | --- | --- |
| 210001 | 2002 | 阿里云公共 DNS | `223.5.5.5` |
| 210002 | 2002 | 阿里云公共 DNS | `223.6.6.6` |
| 210003 | 2002 | 阿里云公共 DNS | `2400:3200::1` |
| 210004 | 2002 | 阿里云公共 DNS | `2400:3200:baba::1` |
| 210005 | 2003 | Google Public DNS | `8.8.8.8` |
| 210006 | 2003 | Google Public DNS | `8.8.4.4` |
| 210007 | 2003 | Google Public DNS | `2001:4860:4860::8888` |
| 210008 | 2003 | Google Public DNS | `2001:4860:4860::8844` |

## 选取依据

- [阿里云公共 DNS](https://alidns.com/)列出服务地址。[官方加密 DNS 接入示例](https://help.aliyun.com/zh/dns/httpdns-ios14-native-encryption-dns-scheme)
  逐项列出这四个地址的 443 端口。[安全传输介绍](https://developer.aliyun.com/article/757592)
  给出 `dns.alidns.com` 的接入方式。[阿里云服务分类](https://help.aliyun.com/zh/dns/free-service-disclaimer)
  将 DoH 和 DoT 接入归为移动解析 HTTPDNS。目录沿用“阿里云公共 DNS”这一
  服务名来标示端点归属，无法从地址判断具体产品、请求内容或是否免费。
- [Google 公共 DNS 地址表](https://developers.google.com/speed/public-dns/docs/using)
  和[安全传输文档](https://developers.google.com/speed/public-dns/docs/secure-transports)
  标明地址和 HTTPS 服务。[Windows 已知 DoH 服务器表](https://learn.microsoft.com/en-us/windows-server/networking/dns/doh-client-support)
  也逐项列出这四个地址。服务端还支持 JSON 接口，单靠地址无法区分 API。

## 暂不扩展的范围

- 腾讯云 DNSPod 的[接入公告](https://docs.dnspod.cn/notices/mian-fei-ban-dot-dohbu-zai-gong-kai-ipjie-ru-de-gong-gao/)
  于 2024 年 9 月 29 日起停止公开推荐免费版 DoH、DoT 的两个固定 IP。
  公告并未声明立即下线。保留 `doh.pub`、`dot.pub` 主机条件和原有 53 端口条件，
  不从 `119.29.29.29` 的普通 DNS 支持推断 TCP/443 用途。
- Windows 也列出 Cloudflare 的地址。Cloudflare 的[连接检查说明](https://developers.cloudflare.com/1.1.1.1/check/)
  明确使用 `https://1.1.1.1/help` 提供诊断网页。为避免将无主机名的网页检查
  归入解析服务，本版对这一组地址保留现有主机与 53、853 端口规则。
- 不扩展到邻近地址、网段、UDP/443、TCP/8443 或其他 HTTPS 连接。

## 运行和验证

r19 能校验兼容的 FLR1 镜像，使用新增的 TCP/443 回退需升级到 r20。
在观察模式下，核心先处理可用的 TLS 主机名。遇到可见但未收录的主机、
ECH、格式错误、冲突或不完整的握手时，不能用端点覆盖解析结果。
无可用采样或完整握手未携带 SNI 时，核心才在允许的状态下检查精确端点。
命中后主机名仍可为空，页面可同时显示服务名与目标 IP。

[复现命令](RULE_SOURCES.md#reproduce-v9-through-v17)核验 v9 至 v17 的独立摘要。
[端点测试](../engine/tests/fl_test.c)核对地址、协议、端口、服务和学习标志。
[目录回放](../app/tests/catalog_replay.py)检查有无主机证据时的归属。
[升级与恢复](OPENWRT.md#optional-rule-updates)说明如何从 v14、v15 或 v16
切换到 v17 并在需要时离线恢复内置 v14。
