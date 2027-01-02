# FlowLoom engine

This directory contains the bounded connection-local parser and immutable DIDX rule reader used by FlowLoom. It is designed for a small Linux/OpenWrt process. The forwarding path can continue while the parser waits for a limited handshake prefix.

## C API

`include/flowloom_fl.h` is the integration API. Open one validated rule image with `fl_rules_open` and keep a zeroed `struct fl_handshake` for each connection generation. Feed only client-to-server TCP payloads with stream-relative offsets.

The daemon calls `fl_buffer` for each fragment. It checks the sequence of
events and calls `fl_finish` once when all issued fragments have arrived.
This keeps a single prefix and coverage bitmap per active sample. A late
conflicting retransmission invalidates the whole generation. A gap, malformed
name or exhausted budget cannot publish an earlier candidate.

Callers with an ordered stream can use `fl_feed` for immediate evaluation.
It returns `FL_MORE`, `FL_HIT`, `FL_UNKNOWN`, or `FL_CONFLICT`. Invalid
arguments return a negative value. Results include service and rule IDs,
evidence, a normalized host when available, the reason and learning eligibility.
Use `fl_clear` before reusing a handshake for another generation.

`include/flowloom_engine.h` is the lower-level parser API. It accepts a caller-owned immutable DIDX view and is useful to tests or a different loader. `flowloom_engine` stores at most 4096 bytes and detects inconsistent overlapping fragments. It does not allocate, open sockets, make DNS requests, or inspect payload after the first protocol evidence.

TLS accepts one complete ClientHello across one or more handshake records and requires a single DNS host_name. ECH is reported as `ech_outer_only` and never guessed. HTTP accepts the first origin-form HTTP/1.1 request and exactly one Host header. Duplicate Host, malformed authority, invalid names, and incomplete headers remain unknown. Endpoint matching labels the observed public DNS endpoint. `119.29.29.29:53/UDP` is Tencent DNSPod and `223.5.5.5:53/UDP` is Alibaba public DNS. The endpoint itself does not prove an application or a queried name.

## Rules

The shipped `build/services.flr` contains service metadata, a sorted endpoint table and a DIDX host index. Rebuild it from the reviewed public catalogue with the Python standard library.

```sh
python3 -B -S tools/rulec.py rules/services.json build/services.flr
python3 -B -S tests/catalog_test.py
```

The built-in **v14** covers 323 services, 1,118 distinct hostnames,
1,469 host clauses and 66 DNS endpoints (1,535 total conditions). It includes
all v13 conditions and the [reviewed mirror hosts](../docs/RULE_SOURCES_V14_V15.md).
Signed **v16** adds [two hosts](../docs/RULE_SOURCES_V16.md) to the 20
introduced in v15. All 22 additions match exact names over TLS/443 and
HTTP/80. Signed **v17** adds [eight TCP/443 endpoints](../docs/RULE_SOURCES_V17.md)
for Alibaba Cloud and Google Public DNS. An endpoint identifies the provider
without proving a DNS query. Signed **v18** adds [game downloads](../docs/RULE_SOURCES_V18.md).
It covers 1,216 distinct hostnames, 1,693 host clauses and 74 endpoints
(1,767 total conditions). The catalogue revision
is independent of the FLR1 container format.

In `rules/update.json`, each three-field row (`id`, `service`, `domain`)
adds an exact TLS/443 condition. An explicit `"evidence": "http"` selects
HTTP/80 instead. An optional "match" value of "subdomains" requires a
reviewed service and suffix. It covers strict descendants only. A separate
exact condition covers the root. Both protocols must agree on the owner. Duplicate clauses, unknown
services and reassigning a different service's suffix are rejected. Updates
cannot add services. An optional `endpoints` array accepts exact TCP/443
entries only for the eight reviewed resolver addresses. Each row must name
the same non-learning DNS service as the existing TCP/853 entry.

Use core r20 for TCP/443 endpoint fallback. From `engine/`, expand the
additive JSON and compare the staged v18 image.

```sh
mkdir -p ../.local
python3 -B -S tools/update_rules.py --json ../.local/services-v18.json --flr ../.local/services-v18.flr
python3 -B -S tests/update_test.py --stable ../rulesets/stable
```

The [replay guide](../docs/RULE_SOURCES.md#reproduce-v9-through-v18) includes
compatibility and authentication checks. The [TCP signature experiment](../docs/SIGNATURES.md)
runs only in tests. The runtime library exports the parser and rule reader.
The router maps the validated archive read-only. It needs no Python runtime.
See [rule sources](../docs/RULE_SOURCES.md) and the [offline tools](tools/README.md)
for the separate synthetic JSON, protobuf and DIDX exchange example.

## Tests

```sh
make test
./tests/prefix_test --bench
```

The C tests cover out-of-order fragments, holes, overlap, split TLS records, ECH, malformed lengths, HTTP Host, terminal states and public DNS endpoints. The optional benchmark measures in-memory assembly and parsing of synthetic HTTP prefixes. It excludes I/O, the rule lookup, kernel observation and forwarding.
