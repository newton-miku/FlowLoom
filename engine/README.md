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

Revision **v10** contains 322 services, 906 distinct hostnames, 1,218
host clauses and 66 public DNS endpoints (1,284 conditions). Revision **v11**
adds 126 exact TLS/443 names to 83 services, for 1,032 distinct hostnames,
1,344 host clauses and 1,410 total conditions. Revision **v12** adds 33 more
exact TLS/443 names across 13 services, for 1,065 distinct hostnames, 1,377
host clauses and 1,443 total conditions. Revision **v13** adds 18 exact TLS/443
names for six video services, for 1,083 distinct hostnames, 1,395 host clauses
and 1,461 total conditions. The catalogue revision is independent
of the FLR1 container format. `workspace.turns.goog` is intentionally absent
because its ownership was not sufficiently verified.

From `engine/`, expand the additive JSON into the complete v13 image and check
the staged bytes against the reviewed revisions. Routers on v10, v11 or v12
can apply v13 directly.

```sh
mkdir -p ../.local
python3 -B -S tools/update_rules.py --json ../.local/services-v13.json --flr ../.local/services-v13.flr
python3 -B -S tests/update_test.py --stable ../rulesets/stable
```

The [replay guide](../docs/RULE_SOURCES.md#reproduce-v9-through-v13) includes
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
