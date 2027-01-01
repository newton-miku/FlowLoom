# Public rule sources

The checked-in catalogue is a normalized FlowLoom-owned data file. It contains
only reviewed domain and endpoint conditions. It does not contain the OAF
`feature.bin`, online feature downloads, private iKuai data, or opaque byte
signatures.

## Sources used for the current catalogue

| source | revision | license | use |
| --- | --- | --- | --- |
| [newton-miku/clash_rules](https://github.com/newton-miku/clash_rules) | `48037ed9f8a4d3a37122850db9763e109a48e74a` | Repository license must be checked at import time | Focused GitHub, OpenAI, Claude, Xbox and Steam list fragments |
| [ACL4SSR/ACL4SSR](https://github.com/ACL4SSR/ACL4SSR) | `a901ebd628df86146e4cea79a458b13c1c824843` | CC BY-SA 4.0 where the repository's file and license cover the selected data | Focused Apple, Microsoft, OneDrive, Bing, Netflix and Telegram fragments |
| [destan19/OpenAppFilter](https://github.com/destan19/OpenAppFilter) | `0f18d06115870973e446a4498ae7c33fab8f3ca2` | GPL-2.0 | Architecture and public implementation reference only |

The source list files are not vendored. `engine/tools/import_public_rules.py`
accepts local checkouts and imports only `DOMAIN` and `DOMAIN-SUFFIX` records.
It rejects keyword rules, CIDR blocks, ad-block lists, malformed names and
shared infrastructure domains that would create false application ownership.

## OAF boundary

OAF demonstrates a useful flow-based DPI architecture and custom feature
loading model. Its open-source implementation is useful as a design reference.
The OAF feature library is treated as a separate artifact and is not copied into
FlowLoom. This keeps the public repository auditable and avoids mixing an
opaque, versioned binary library with the documented FLR format.

## Reviewed revisions

Revision 5 ships 131 services, 639 host conditions and 66 public DNS endpoint
conditions. The WeChat roots `weixin.qq.com`, `wx.qq.com` and `wechat.com`
retain exact rules and add strict label-bounded child rules. OOPZ uses the
same exact-plus-child form for `oopz.cn`. Revision 6 adds 109 exact TLS hosts
on TCP 443, yielding 748 host conditions and 66 endpoint conditions. Revision
7 preserves those 109 hosts and adds 95 more exact TLS hosts across 35 existing
services. The resulting full image has 843 host conditions, 66 endpoint
conditions and 909 total conditions. Endpoint rules cover public DNS UDP/TCP
53 and reviewed DoT TCP 853 destinations. An encrypted DNS hostname requires a
visible TLS ClientHello.

The service catalogue gains OOPZ in revision 5. Install packages with the
new built-in catalogue before applying revision 6 or revision 7. Older
packages reject a different service catalogue during hot reload. All existing
service metadata and the v6 exact TLS hosts are preserved. Revision 7 remains
additive and changes no service IDs, categories, learning flags or endpoint
ownership.

The following first-party sources were checked on 2027-01-01 UTC.
The build runs offline and does not fetch upstream lists.

* [Weixin](https://weixin.qq.com/), [WeChat Web](https://wx.qq.com/) and
  [WeChat](https://www.wechat.com/) link to their service hosts. A match
  denotes a WeChat service, including embedded pages and resources. It
  cannot establish the client process or a QR scan.
* [AlloyTeam's website guide](https://github.com/AlloyTeam/alloyteam.github.com#readme)
  uses `tajs.qq.com/stats` for website analytics. A request to this shared
  host alone cannot identify WeChat. The catalogue leaves `tajs.qq.com`
  and its subdomains unassigned.
* [OOPZ](https://www.oopz.cn/) uses `oopz.cn` and subdomains. Both this
  service and WeChat have learning disabled.
* [Tencent DNSPod](https://cloud.tencent.com/document/product/302/110786)
  lists `dot.pub` for DoT and `doh.pub` for DoH. These names only match
  TLS on TCP 853 and 443 respectively. The conventional DNS addresses
  are kept on port 53.
* [Alibaba Cloud DNS](https://alidns.com/),
  [Google Public DNS](https://developers.google.com/speed/public-dns/docs/using)
  and its [DoT setup](https://developers.google.com/speed/public-dns/docs/dns-over-tls)
  and [Cloudflare DoT](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-tls/)
  inform the TCP 853 address list. An endpoint match gives the provider
  when a handshake name is unavailable. A port alone cannot establish the
  provider, protocol or query contents.
* [Cloudflare resolver addresses](https://developers.cloudflare.com/1.1.1.1/ip-addresses/)
  and [Families](https://developers.cloudflare.com/1.1.1.1/setup/) cover
  the IPv4 and IPv6 Families resolvers and their encrypted DNS names.
* [GitHub](https://github.com/) and [runner domains](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)
  identify the documentation, CLI, support, repository tooling and registry.
* [Tailscale firewall guidance](https://tailscale.com/docs/reference/faq/firewall-ports)
  and its [relay map](https://controlplane.tailscale.com/derpmap/default)
  identify the control, log and package distribution hosts and 92 additional
  relay names in v4. A relay can carry any application.
* [Steam](https://store.steampowered.com/), [DeepSeek](https://www.deepseek.com/),
  [Google Maps](https://developers.google.com/maps/domains),
  [KDocs](https://www.kdocs.cn/) and [Microsoft 365](https://learn.microsoft.com/en-us/microsoft-365/enterprise/urls-and-ip-address-ranges)
  provide the service-specific pages and APIs added in v3.
* First-party product pages checked for revision 7 include [Doubao](https://www.doubao.com/),
  [WeChat Web](https://wx.qq.com/), [QQ Mail](https://mail.qq.com/),
  [Taobao](https://www.taobao.com/), [Tmall](https://www.tmall.com/),
  [JD](https://www.jd.com/), [Tencent Video](https://v.qq.com/),
  [Bilibili](https://www.bilibili.com/), [NetEase Cloud Music](https://music.163.com/),
  [iQIYI](https://www.iqiyi.com/), [Youku](https://www.youku.com/),
  [Douyu](https://www.douyu.com/), [WPS](https://www.wps.cn/),
  [DingTalk](https://www.dingtalk.com/), [Tencent Meeting](https://meeting.tencent.com/),
  [QQ Music](https://y.qq.com/), [Aliyun Drive](https://www.alipan.com/),
  [Amap](https://www.amap.com/), [Meituan](https://www.meituan.com/),
  [Figma](https://www.figma.com/), [Slack](https://slack.com/), [PyPI](https://pypi.org/),
  [GitLab](https://gitlab.com/) and [Bitbucket](https://bitbucket.org/).
  Only product-specific hosts linked by these pages were selected. Shared CDN,
  analytics, advertising, authentication and telemetry hosts were excluded.
* Microsoft documents `microsoftpersonalcontent.com` as the destination for a
  migrated OneDrive consumer file in its [required Office diagnostic data](https://learn.microsoft.com/en-us/microsoft-365-apps/privacy/required-diagnostic-data).
  Revision 7 therefore adds only the exact host `my.microsoftpersonalcontent.com`
  to OneDrive. It does not add the parent domain or arbitrary subdomains.
* [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/),
  [Docker](https://docs.docker.com/desktop/setup/allow-list/),
  [OpenWrt](https://openwrt.org/) and [Wikipedia](https://www.wikipedia.org/)
  provide the webhook, distribution, project and language hosts added in v4.

Reproduce the complete v7 candidate from the additive review file.

```sh
python3 -B -S engine/tools/update_rules.py --json .local/services-v7.json --flr .local/services-v7.flr
./app/flowloomd --check-rules .local/services-v7.flr --compatible-with engine/build/services.flr
python3 -B app/tests/catalog_replay.py ./app/flowloomd .local/services-v7.flr .local/services-v7.json
```

The router consumes a full FLR file. The JSON review file is a workstation
build input. The update compiler rejects metadata changes, unknown service
IDs, duplicate hosts, non-increasing revisions and duplicate rule IDs.

## Earlier additions

The version 2 catalogue includes 130 services, 604 domain rules and 30 public DNS
endpoint rules. The endpoint IDs for the original UDP/TCP DNS records are
preserved. The manually reviewed additions include Feishu, Doubao, Steam API,
Perplexity, Gemini, WhatsApp, Signal, TikTok, Grok and public DNS hostnames.
Dungeon Fighter Online, Genshin Impact and DingTalk use their existing
canonical service IDs.

The catalogue uses explicit hosts for the Feishu and Doubao web front
ends, three Feishu service endpoints and a Tailscale relay. The exact host
`api100-eeft-gateway-quic-v6-lf.feishu.cn` was verified over TLS on TCP
443. The word `quic` in its DNS name says nothing about the transport of
a particular connection. UDP 443 and shared telemetry such as
`log.zijieapi.com` remain unassigned. These additions
do not widen matches to arbitrary tenant subdomains or shared parent domains.
A relay hostname identifies the relay service only. It gives no information
about the applications carried inside that tunnel.

The newer Perplexity, Gemini, WhatsApp, Signal, TikTok and Grok entries are
manually curated exact-host probes. They are intentionally marked
`learnable: false` until a future release adds service-specific ownership
evidence and a stable first-party source link for each host.

Rules deliberately avoid generic GitHub hosting, shared Microsoft/Azure/CDN
infrastructure and company-wide miHoYo or HoYoverse roots. A host is assigned
to one service where possible. Shared infrastructure is omitted when it cannot
support a defensible application attribution. New services default to
`learnable: false` when their hosts may be served through shared infrastructure.
Domain rules are evidence-bound
to TLS SNI or HTTP Host and are not treated as proof when the connection is
ECH-hidden or lacks observable handshake evidence.

The catalogue remains subject to the applicable upstream terms where selected
source data is retained. The software and importer remain GPL-2.0-only. The
importer does not claim a license for a source repository unless its checked-in
license covers the selected file. Changes to imported data should keep the
source revision and a short review note in this document.
