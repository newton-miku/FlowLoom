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
| [destan19/OpenAppFilter](https://github.com/destan19/OpenAppFilter) | `282ea051b10a4c0ffc67037d631793b655c50b9d` | GPL-2.0 | Architecture and public implementation reference only |

[The importer](../engine/tools/import_public_rules.py) reads local lists only.
It accepts a reviewed combination of list, exact hostname and service ID.
`DOMAIN-SUFFIX` can suggest the listed name alone. It never grants ownership
of its descendants. Keywords, CIDRs, ads and unreviewed hosts are skipped.
Existing and pending hosts and names covered by another service's strict
child-domain rule are excluded. Output goes to a separate JSON candidate.
Review it before changing the catalogue. A run can legitimately add zero hosts.

OpenAppFilter is an implementation reference. [The coverage audit](OAF_COVERAGE_AUDIT.md)
distinguishes the code revision from individual feature samples. No proprietary
conditions or feature files from OAF or iKuai were imported.

## Reviewed revisions

| FLR1 image | Services | Host clauses | Distinct hostnames | DNS endpoints | Total clauses | Bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Historical built-in v8 | 189 | 953 | 641 | 66 | 1,019 | 62,934 |
| Historical update v9 | 189 | 1,084 | 772 | 66 | 1,150 | 77,014 |
| Built-in v10 | 322 | 1,218 | 906 | 66 | 1,284 | 96,612 |
| Signed update v11 | 322 | 1,344 | 1,032 | 66 | 1,410 | 102,204 |

### Evidence for v10 and v11

v10 retains all 189 services, 1,084 host conditions and 66 endpoints from
v9, including the 131 names previously offered as a separate update.
It adds 133 services (IDs 1186–1318) with learning disabled. These include
54 games and eight education services. Each new service starts with one
exact TLS/443 hostname. The 134th new name, `www.yuanshen.com`, belongs to
the existing Genshin Impact service (1104). No v9 conditions were removed.

v11 keeps all v10 service metadata and endpoints. The [build-time additions](../engine/rules/update.json)
supply 126 more exact TLS/443 names for 83 of those services. The
[host review table](RULE_SOURCES_V10_V11.md) records all 260 additions
relative to v9 and their first-party references. Rule IDs 150336–150595
span both revisions. See the version column for the first image containing
each name.

Upgrade to the core with v10 before applying the complete, signed v11 image.
The [upgrade and restore guide](OPENWRT.md#optional-rule-updates) explains
how to return to v10 without network access.

### Evidence for v8 and v9

v8 retains v7's 843 host clauses. It adds 108 exact clauses for 58 new
services (IDs 1128–1185, learning disabled) and two for existing services.
The latter cover `appcfg.v.qq.com` over TLS/443 and `dns.weixin.qq.com.cn`
over HTTP/80. HTTP sampling is opt-in. The other new HTTP/80 clause covers
`ctldl.windowsupdate.com`. The 66 DNS endpoints comprise 23 UDP/53,
23 TCP/53 and 20 TCP/853 combinations.

v9 adds 131 exact TLS/443 names (IDs 150205–150335) across 35 existing
services. Both historical images have identical service metadata and
endpoint ownership.

The current [catalogue](../engine/rules/services.json) retains the v8 names and
matching conditions. Examples include [npmmirror](https://npmmirror.com/),
[Syncthing](https://syncthing.net/), the [TUNA](https://mirrors.tuna.tsinghua.edu.cn/)
and [USTC](https://mirrors.ustc.edu.cn/) mirrors, [Microsoft Update Catalog](https://www.catalog.update.microsoft.com/)
and [Huorong](https://www.huorong.cn/). A valid certificate or an HTTP status
can support a host check. Neither establishes which program made a request.

The [built-in catalogue](../engine/rules/services.json) retains the exact
name and service for each v9 addition. The sources below are the product
pages, redirects and linked resources used in the review. The first column
gives inclusive rule IDs. No wildcard permission is inferred from a link.

| Rule IDs | First-party references |
| --- | --- |
| 150205–150216 | [Doubao](https://www.doubao.com/chat), [Battle.net](https://battle.net/), [DeepSeek](https://chat.deepseek.com/), [Huya](https://www.huya.com/) |
| 150217–150232 | [Xbox](https://www.xbox.com/en-US/), [Nintendo](https://www.nintendo.com/us/) |
| 150233–150242 | [League of Legends](https://lol.qq.com/main.shtml), [Minecraft](https://www.minecraft.net/en-us), [VALORANT](https://playvalorant.com/en-us/) |
| 150243–150246 | [Syncthing](https://syncthing.net/), [TUNA](https://mirrors.tuna.tsinghua.edu.cn/) |
| 150247–150266 | [Kugou](https://www.kugou.com/), [Kuwo](https://www.kuwo.cn/), [Ximalaya](https://www.ximalaya.com/), [Qishui](https://www.qishui.com/), [Qingting FM](https://www.qtfm.cn/) |
| 150267–150292 | [Mango TV](https://www.mgtv.com/), [AcFun](https://www.acfun.cn/), [CCTV](https://www.cctv.com/), [Yangshipin](https://www.yangshipin.cn/) |
| 150293–150314 | [Douban](https://www.douban.com/), [Vipshop](https://www.vip.com/), [BOSS Zhipin](https://www.zhipin.com/), [Autohome](https://www.autohome.com.cn/) |
| 150315–150322 | [WeRead](https://weread.qq.com/), [CrossFire](https://cf.qq.com/), [Zenless Zone Zero](https://zzz.mihoyo.com/), [Identity V](https://id5.163.com/), [Onmyoji](https://yys.163.com/) |
| 150323–150330 | [Eggy Party](https://party.163.com/), [Eggy Party global](https://www.eggyparty.com/), [Naraka](https://www.yjwujian.cn/) |
| 150331–150335 | [TapTap](https://www.taptap.com/), [Roblox](https://www.roblox.com/), [LinkedIn](https://www.linkedin.com/), [Huorong](https://www.huorong.cn/) |

### Retained first-party sources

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

## Reproduce v10 and v11

From the repository root on Linux, use Python 3.9+, Make and a C11 compiler.
The checked-in service catalogue rebuilds the v10 built-in image. The update
checker reconstructs v11 from its additive JSON, verifies the historical v9
baseline, and checks the staged signed image when `--stable` is supplied.

```sh
mkdir -p .local
make -C app all
python3 -B -S engine/tests/catalog_test.py
python3 -B -S engine/tools/rulec.py engine/rules/services.json .local/services-v10.flr
cmp engine/build/services.flr .local/services-v10.flr
python3 -B -S engine/tools/update_rules.py --json .local/services-v11.json --flr .local/services-v11.flr
python3 -B -S engine/tests/update_test.py --stable rulesets/stable
./app/flowloomd --check-rules .local/services-v11.flr --compatible-with engine/build/services.flr
python3 -B -S app/tests/catalog_replay.py ./app/flowloomd
python3 -B -S app/tests/catalog_replay.py ./app/flowloomd .local/services-v11.flr .local/services-v11.json
```

The first two digests are historical references. The last two check the files built above.

```text
54f3266d8e5ae3c302fef77963dda71f79c4151dc1582e114d54bc0341d45c30  historical-v8.flr
c29e5be62fa1bf7353aef53243cbb0515cc3b3cad838f8b9f9e5f5e97948078c  historical-v9.flr
1028d1943b8e7a1b80addd3fbe9e0ba819cac4e39ebd136d87d8348971d95ca8  services-v10.flr
52de69630fc2189147925746f008e9f75ed86f89d665dd01a1d2eff078a0001a  services-v11.flr
```

For publisher authentication, install `usign` and run
`python3 tools/publish_rules.py --verify --daemon ./app/flowloomd` against the
pinned public key. The router receives a complete FLR image. The additive JSON
stays on the build host. Replay checks expected decisions for synthetic
examples. Measuring accuracy requires independently labelled traffic.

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
