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

Revision 3 ships 130 services, 627 exact host conditions and 46 public DNS
endpoint conditions. Revision 4 adds 109 exact TLS hosts on TCP 443, yielding
736 host conditions and 46 endpoint conditions. Both use the same service
IDs, names, categories and learning flags. Endpoint rules apply only to
UDP/TCP 53. An encrypted DNS hostname requires a visible TLS ClientHello.

The following first-party sources were checked on 2027-01-01.
The build runs offline and does not fetch upstream lists.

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
* [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/),
  [Docker](https://docs.docker.com/desktop/setup/allow-list/),
  [OpenWrt](https://openwrt.org/) and [Wikipedia](https://www.wikipedia.org/)
  provide the webhook, distribution, project and language hosts added in v4.

Reproduce the complete v4 candidate from the additive review file.

```sh
python3 -B -S engine/tools/update_rules.py --json .local/services-v4.json --flr .local/services-v4.flr
./app/flowloomd --check-rules .local/services-v4.flr --compatible-with engine/build/services.flr
python3 -B app/tests/catalog_replay.py ./app/flowloomd .local/services-v4.flr .local/services-v4.json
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
