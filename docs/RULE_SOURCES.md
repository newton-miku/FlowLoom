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
| Historical built-in v10 | 322 | 1,218 | 906 | 66 | 1,284 | 96,612 |
| Signed update v11 | 322 | 1,344 | 1,032 | 66 | 1,410 | 102,204 |
| Signed update v12 | 322 | 1,377 | 1,065 | 66 | 1,443 | 103,875 |
| Signed update v13 | 322 | 1,395 | 1,083 | 66 | 1,461 | 104,697 |
| Built-in v14 | 323 | 1,469 | 1,118 | 66 | 1,535 | 107,071 |
| Signed update v15 | 323 | 1,509 | 1,138 | 66 | 1,575 | 108,404 |
| Signed update v16 | 323 | 1,513 | 1,140 | 66 | 1,579 | 108,530 |
| Signed update v17 | 323 | 1,513 | 1,140 | 74 | 1,587 | 108,786 |
| Signed update v18 | 323 | 1,693 | 1,216 | 74 | 1,767 | 114,288 |
| Built-in v19 | 1,727 | 7,886 | 4,287 | 74 | 7,960 | 488,513 |
| Signed update v20 | 1,727 | 9,905 | 6,116 | 74 | 9,979 | 640,002 |

See [v19 and v20 sources and download groups](RULE_SOURCES_V19.md) for the expanded catalogue.

One hostname can have separate clauses for TLS SNI, HTTP Host, exact
matches and strict subdomains. Totals include every DNS endpoint in each image.

### Evidence for v10 through v18

v10 retains all 189 services, 1,084 host conditions and 66 endpoints from
v9, including the 131 names previously offered as a separate update.
It adds 133 services (IDs 1186–1318) with learning disabled. These include
54 games and eight education services. Each new service starts with one
exact TLS/443 hostname. The 134th new name, `www.yuanshen.com`, belongs to
the existing Genshin Impact service (1104). No v9 conditions were removed.

v11 keeps all v10 service metadata and endpoints. It adds 126 exact TLS/443
names for 83 of those services. The
[host review table](RULE_SOURCES_V10_V11.md) records all 260 additions
relative to v9 and their first-party references. Rule IDs 150336–150595
span both revisions.

v12 is cumulative and adds 33 exact TLS/443 names across 13 existing services.
The additions use rule IDs 160001–160034, with 160020 deliberately omitted
because `workspace.turns.goog` did not have sufficient ownership evidence.
The [v12 review table](RULE_SOURCES_V12.md) records each addition and
its source. All service metadata, endpoints and earlier rules stay unchanged.

v13 adds 18 exact TLS/443 names for six existing video services. The
[v13 review table](RULE_SOURCES_V13.md) links rule IDs 170001–170018 to
first-party live streams, playback APIs, comments and channel configuration.
These requests identify a service. They cannot establish that someone watched
a video. Service metadata, endpoints and address learning remain unchanged.

The built-in v14 image retains all v13 conditions, adds HTTP/80 counterparts
for the Tsinghua and USTC mirror hosts, and introduces 35 verified education
network mirror hosts. Signed v15 adds 20 more. The [v14 and v15 review
table](RULE_SOURCES_V14_V15.md) lists all 59 hosts.

Signed v16 retains those hosts and adds the [DGUT and SCAU mirror
entries](RULE_SOURCES_V16.md) to service 2100. Rules 200001–200004 match
exact TLS/443 SNI and HTTP/80 Host values. All 61 entries keep address
learning disabled. Core r19 supplies the required service catalogue. See
the [upgrade and restore guide](OPENWRT.md#optional-rule-updates).

Signed v17 keeps every v16 condition and adds [eight exact TCP/443
endpoints](RULE_SOURCES_V17.md) for Alibaba Cloud and Google Public DNS.
Rule IDs 210001–210008 identify the provider only. The r20 daemon can
use them when a hostname is unavailable. An endpoint cannot establish
whether a DNS request occurred. It does not enable address learning.

Signed v18 adds [180 host clauses](RULE_SOURCES_V18.md) for 12 game services.
The importer's optional game list audit checks both TLS and HTTP on the
listed names, including pending rules. It grants no automatic suffix matches.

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

<a id="reproduce-v9-through-v17"></a>

## Reproduce v9 through v20

From the repository root on Linux, use Python 3.9+, Make and a C11 compiler.
The current source builds v19. The [transfer boundaries](../engine/tools/game_downloads.py)
restore historical rule ownership when reconstructing the v14 catalogue.
The [v18 patch](../engine/rules/update-v18.json) is retained separately from
the [v20 patch](../engine/rules/update.json). The checker verifies historical
digests and both channels. Use the daemon to check compatibility and replay
the expected decisions across catalogue generations.

```sh
mkdir -p .local
make -C engine build/services.flr PYTHON=python3
make -C app all
python3 -B -S engine/tests/catalog_test.py
python3 -B -S engine/tools/rulec.py engine/rules/services.json .local/services-v19.flr
cmp engine/build/services.flr .local/services-v19.flr
python3 -B -S engine/tools/update_rules.py --json .local/services-v20.json --flr .local/services-v20.flr
python3 -B -S engine/tests/update_test.py --stable rulesets/catalog-19 --previous-dir .local
python3 -B -S engine/tests/game_lists_test.py
./app/flowloomd --check-rules .local/services-v20.flr --compatible-with .local/services-v19.flr
for before in 14 15 16 17; do
  ./app/flowloomd --check-rules .local/v18.flr --compatible-with ".local/v$before.flr"
done
for before in 10 11 12; do
  ./app/flowloomd --check-rules .local/v13.flr --compatible-with ".local/v$before.flr"
done
for v in v9 v10 v11 v12 v13 v14 v15 v16 v17 v18 services-v20; do
  python3 -B -S app/tests/catalog_replay.py ./app/flowloomd ".local/$v.flr" ".local/$v.json"
done
python3 -B -S app/tests/catalog_replay.py ./app/flowloomd
```

The first SHA-256 digest is a historical reference. The remaining twelve
correspond to the files built above. Replay without file arguments uses v19.

```text
54f3266d8e5ae3c302fef77963dda71f79c4151dc1582e114d54bc0341d45c30  historical-v8.flr
c29e5be62fa1bf7353aef53243cbb0515cc3b3cad838f8b9f9e5f5e97948078c  v9.flr
1028d1943b8e7a1b80addd3fbe9e0ba819cac4e39ebd136d87d8348971d95ca8  v10.flr
52de69630fc2189147925746f008e9f75ed86f89d665dd01a1d2eff078a0001a  v11.flr
637030bfe23ef13e11da9afd5e44566f1e11ca16bc7de3f3ff2d65f060b44f92  v12.flr
1fa6a810d648f3e5564d1a5f18f52e182968080ceb970eb2ec9d6eb153077161  v13.flr
d51e3b921f3133a399e42dbdf03d17f5552911a74762f94a4f138764b4eb1b08  v14.flr
a8b0ac4ecbd28beb59abad28f803be850207c79958e04e4f790bc4b871e79c46  v15.flr
7b2f27bbb1eb0f017a86159e9ac868a099d272aa19506d9856a4385710e4ac52  v16.flr
b21dc27af11818045b062d4bdf7318842bbbb1fd7438f741258886cf878463f6  v17.flr
c4dc77e57d18a18d4cca5141cde70e46ae6e2c642f11527ca7c837b7a98ecf1a  v18.flr
bce8af0c7cc0d012a9e4cfa6407f625f40f8b58922e6d2e6390b5839ec91ef33  services-v19.flr
e20c202934849c6a9572e38ed0fe3b9b9ddba5fabff7f668fab71a06b632c375  services-v20.flr
```

For publisher authentication, install `usign` and run
`python3 tools/publish_rules.py --verify --daemon ./app/flowloomd` against the
pinned public key. This also checks that `rulesets/catalog-19/flowloom.flb`
contains the original manifest, signature and complete FLR in order. The additive JSON
stays on the build host. Replay checks expected decisions for synthetic
examples. Measuring accuracy requires independently labelled traffic.

### Measure coverage on a single export

After building the full catalogues above, compare v15 and v16 on the same
LuCI export. Keep the export and report outside the public tree. The
[offline reporting guide](COVERAGE_REPORT.md) explains the denominators,
anonymous UDP grouping and opt-in private hostname list.

```sh
python3 -I -B tools/coverage_report.py --input .local/flowloom-records.ndjson \
  --baseline .local/v15.json --candidate .local/v16.json \
  --output .local/coverage-comparison.md
```

Only TCP records with usable hostname evidence can change ownership in
this replay. Other records keep their observed results. The v17 endpoint
additions require a daemon replay, as shown above. The cumulative
`engine/rules/update.json` needs expansion with `update_rules.py` before use.

### v11 to v12 performance check

The FLR image grew by 1,671 bytes (1.635%). On Windows x86-64, one
[benchmark binary](../engine/benchmarks/bench_engine.c) ran against both
images on one logical CPU. It used MinGW GCC 16.1.0, two warm-up pairs
and 20 measured pairs, alternating which image ran first. To run a pair
from the repository root, use the same options and the files built above.

```sh
gcc -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror -Iengine/include \
  engine/src/flowloom_engine.c engine/src/flowloom_fl.c engine/src/didx.c \
  engine/src/didx_file.c engine/benchmarks/bench_engine.c -o .local/bench
.local/bench .local/v11.flr 1000000
.local/bench .local/v12.flr 1000000
```

The table gives per-call medians across runs and the distribution of
`(v12 time / v11 time − 1) × 100` computed **within each pair**. Negative
values mean lower latency. P10 and P90 describe variation across pairs.
The same synthetic cases produced identical hit counts and checksums.

| Workload | v11 median (ns) | v12 median (ns) | Median paired change | P10 to P90 |
| --- | ---: | ---: | ---: | ---: |
| DIDX lookup | 35.93 | 30.51 | −2.09% | −21.28% to +3.30% |
| Host classification | 53.79 | 60.92 | −0.82% | −9.04% to +24.86% |
| Endpoint | 28.63 | 28.60 | +0.49% | −10.65% to +30.17% |
| HTTP Host | 159.46 | 160.65 | −0.16% | −17.36% to +13.29% |
| TLS SNI | 125.22 | 115.69 | +1.54% | −20.99% to +23.87% |
| 4 KiB TLS | 198.84 | 195.12 | +0.57% | −10.71% to +7.97% |

Variation across pairs exceeds the typical differences here. The test
uses fixed cases shared by both images. It cannot establish a speedup,
forwarding throughput, accuracy or memory use on a router. A separate
load test timed 160 calls to `fl_rules_open` per run. Median load time
went from 379 to 396 µs, with a paired median increase of 4.04%.

### v11 to v13 performance check

A fresh run on Windows 11 x86-64 measured both images with the same
MinGW GCC 16.1.0 binary and flags shown above. To repeat the comparison,
use `.local/v13.flr` for the second image. Pin both processes
to one logical CPU and alternate which image runs first. We discarded two
warm-up pairs and measured 20 pairs. Each workload below ran 1,000,000
iterations per image per pair. The host tests cycled through 20 fixed
cases with 12 hits. HTTP and TLS used `api.github.com`. Both images
produced identical hit counts and checksums.

The table uses this run's v11 baseline. Each paired change is
`(v13 time / v11 time − 1) × 100`, calculated before taking percentiles.

| Workload | v11 median (ns) | v13 median (ns) | Median paired change | P10 to P90 |
| --- | ---: | ---: | ---: | ---: |
| DIDX lookup | 24.54 | 24.70 | +0.21% | −1.32% to +2.68% |
| Host classification | 45.78 | 44.90 | −2.89% | −7.62% to +1.60% |
| Endpoint | 20.48 | 20.43 | −0.29% | −3.03% to +4.17% |
| HTTP Host | 108.49 | 108.41 | +0.11% | −1.18% to +1.59% |
| TLS SNI | 91.61 | 90.92 | +0.79% | −6.57% to +4.00% |
| 4 KiB TLS | 135.82 | 136.16 | −0.66% | −3.60% to +2.65% |

All six ranges span zero. These synthetic cases showed no consistent
slowdown. A separate test timed 160 calls to `fl_rules_open` per run
after two warm-ups, without flushing the file cache. Median open time
including validation rose from 350 to 371 µs (paired median +6.23%).
This cost applies when loading or replacing an image. The tests do not
measure router throughput, eBPF overhead or accuracy on live traffic.

The v13 image grew by 2,493 bytes from v11 and 822 bytes from v12.
The service count stayed at 322. On Linux the [file loader](../engine/src/didx_file.c)
maps the image read-only. Assuming 4 KiB pages, v11 spans 25 pages and
v12 and v13 each span 26. During a v11 to v13 update the
[daemon](../app/flowloomd.c) briefly holds both mappings, an estimated
204 KiB of virtual address space for the two images combined. We did
not measure resident memory on a router.

### v14 through v18 image sizes

The v14 image adds 2,374 bytes over v13. The v15 image adds 1,333 bytes
over v14 and v16 adds 126 bytes over v15. Each additional v17 endpoint
uses 28 bytes plus one 4-byte rule reference, or 256 bytes in total.
With 4 KiB Linux pages, v14 through v17 each span 27 read-only pages (108 KiB).
The v18 image adds 5,502 bytes and spans 28 pages (112 KiB).
Hot-loading v18 from a prior compatible release briefly maps 220 KiB.
This estimate covers the FLR mappings alone. It cannot predict daemon RSS
or hardware forwarding throughput.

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
