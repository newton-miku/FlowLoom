# Public rule sources

The checked-in catalogue is a normalized FlowLoom-owned data file. It contains
only reviewed domain and endpoint conditions. It does not contain the OAF
`feature.bin`, online feature downloads, private iKuai data, or opaque byte
signatures.

## Sources used for the current catalogue

| source | revision | license | use |
| --- | --- | --- | --- |
| [newton-miku/clash_rules](https://github.com/newton-miku/clash_rules) | `48037ed9f8a4d3a37122850db9763e109a48e74a` | Attribution-ShareAlike 4.0 | Focused GitHub, OpenAI, Claude, Xbox and Steam list fragments |
| [ACL4SSR/ACL4SSR](https://github.com/ACL4SSR/ACL4SSR) | `a901ebd628df86146e4cea79a458b13c1c824843` | CC BY-SA 4.0 | Focused Apple, Microsoft, OneDrive, Bing, Netflix and Telegram fragments |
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

## Current additions

The catalogue now includes 127 services, 1,018 domain rules and 30 public DNS
endpoint rules. The manually reviewed additions include Dungeon Fighter Online,
Genshin Impact and DingTalk. Domain rules are evidence-bound to TLS SNI or HTTP
Host and are not treated as proof when the connection is ECH-hidden or lacks
observable handshake evidence.

The catalogue remains CC BY-SA-derived where the source data requires it. The
software and importer remain GPL-2.0-only. Changes to imported data should keep
the source revision and a short review note in this document.
