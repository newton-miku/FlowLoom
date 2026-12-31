# FlowLoom engine

This directory contains the bounded connection-local parser and immutable DIDX rule reader used by FlowLoom. It is designed for a small Linux/OpenWrt process. The forwarding path can continue while the parser waits for a limited handshake prefix.

## C API

`include/flowloom_fl.h` is the integration API. A caller opens one validated rule image with `fl_rules_open`, keeps one `struct fl_handshake` per connection generation, feeds only client-to-server TCP payloads with stream-relative offsets, and calls `fl_finish` at the observation deadline or close. `fl_feed` returns `FL_MORE`, `FL_HIT`, `FL_UNKNOWN`, or `FL_CONFLICT`. Results include a stable service and rule ID, evidence kind, normalized host, reason, and whether the result is safe for time-limited learning.

`include/flowloom_engine.h` is the lower-level parser API. It accepts a caller-owned immutable DIDX view and is useful to tests or a different loader. `flowloom_engine` stores at most 4096 bytes and detects inconsistent overlapping fragments. It does not allocate, open sockets, make DNS requests, or inspect payload after the first protocol evidence.

TLS accepts one complete ClientHello and a single DNS host_name extension. ECH is reported as `ech_outer_only` and never guessed. HTTP accepts the first request and exactly one Host header. Duplicate Host, malformed authority, invalid names, and incomplete headers remain unknown. UDP endpoint matching is separate and only labels the observed public DNS endpoint. `119.29.29.29:53/UDP` is Tencent DNSPod and `223.5.5.5:53/UDP` is Alibaba public DNS. The endpoint itself does not prove an application or a queried name.

## Rules

The offline compiler in `tools/` converts explicit JSON into a deterministic exchange message and a read-only `.didx` image. Install Python `protobuf` and `idna` only on the build machine.

```sh
python3 tools/compile_rules.py rules/example.json build/rules
```

The runtime only maps and validates the `.didx` file. A failed candidate never replaces a live view. This repository ships synthetic rules only. It does not include an iKuai/OAF database, private logs, firmware, or icon assets. See `DIDX-SOURCE-AUDIT.md` for the source and data boundary.

## Tests

```sh
make test
```

The C test suite is synthetic and covers out-of-order fragments, consistent duplicate fragments, conflicting overlap, TLS SNI, ECH, duplicate HTTP Host, malformed input and the two public DNS endpoint labels. Build flags include `-Wall -Wextra -Werror -Wpedantic`.
