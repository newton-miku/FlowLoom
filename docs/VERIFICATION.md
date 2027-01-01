# Verification policy

## Reading the CI results

The [workflow](../.github/workflows/ci.yml) runs four checks in parallel.
The Filogic SDK job requires all four to succeed. A skipped SDK job means
there is no verified installable build for that run. Check the earlier jobs
for the failing step. Restoring an existing SDK cache skips only the cache
save step. Its size and SHA-256 are checked again before extraction.

| Job | What a pass establishes |
| --- | --- |
| Recognition | Reproducible FLR, exchange format round trips, daemon replay and AF_UNIX tests, per-profile RSS limits and a separate ASan/UBSan rebuild |
| Policy | musl build, namespace routing, rollback, WAN loss and recovery, sticky existing connections and TCX-driven learning |
| Management | LuCI loader, native first-child menu pages, permissions, pending stops, expiry, stale replies, export freshness, policy generation, rpcd with mocked and packaged jsonfilter, service lifecycle |
| Observer | Little- and big-endian BPF builds, isolated TCX traffic, cache pressure, recovery and a memory report with TCX attached |
| OpenWrt SDK | Selected dependencies, three IPKs, BPF sections, removal hook behavior, ARM64 daemon replay, observer help and policy validation under QEMU |

The [catalogue replay](../app/tests/catalog_replay.py) checks the service
ID, name, evidence, reason and flow metadata returned by the daemon. It
reuses connection tuples across generations and includes lookalike names,
unlisted subdomains and DNS endpoints on another port. Both the native and
packaged ARM64 programs run it. Most expected identities come from the
reviewed public catalogue. Independent cases also check exact attribution,
shared telemetry, transport and destination port restrictions. A separate
replay checks the anonymous gap counters with details disabled. It checks
the same totals against their parent reasons to prevent double counting.
These checks cannot determine whether a real application owns a domain.

The Linux socket test starts with detail storage disabled, enables a
short lease, clears it and allows a second lease to expire. It checks that
earlier flows cannot reappear through later counter updates. The UI suite
also tests a delayed download response crossing a stop and restart.

The observer job reports daemon RSS, observer RSS and distinct BPF map
estimates separately. The load enters the daemon directly while TCX is idle.
The SDK summary includes the source revision, pinned feeds and checksums.
The full indexing log includes unrelated OpenWrt packages. A failure to
select a required package, build an IPK or validate its contents fails
the SDK job. Policy log entries marked `expected rejection passed` record
intentional invalid inputs and simulated command failures.

## Target hardware

Every release records the compiler, target architecture, kernel capability probe, selected resource profile, observer interface, hardware-offload state, and rule generation. Synthetic tests cover fragmented and reordered handshakes, conflicting overlaps, ECH outer-only handling, shared domains, public DNS endpoint grouping, late-learning boundaries, route-mark preservation and failed reload rollback.

A hardware report must separately measure forwarding throughput, P99 LAN latency, CPU busy, memory high-water mark, hardware-offload hit rate, visible connection count, first-evidence availability, service precision, effective coverage, and event loss. No one number may be used to hide hardware-bypass traffic.

The isolated test harness is intentionally separate from deployment. It uses disposable network namespaces or QEMU RAM guests and never mounts a host filesystem or uses an external NIC.

## r11 OpenWrt RPC acceptance

An isolated acceptance run used OpenWrt 24.10.5 x86-64 with Linux 6.6.142,
`opkg`, `procd`, `rpcd`, `jsonfilter` and the statically built daemon in a
512 MiB RAM-only guest. Synthetic x86-64 packages exercised the actual
install hooks, RPC scripts, core service and synthetic network inventory.
The observer was absent. The test confirmed automatic rpcd registration,
migration of untouched r10 defaults, preservation of a modified conffile and
compatibility with the old six-field configure call. The separate SDK job
checks the target IPKs. The [service tests](../tests/openwrt/init.sh) cover
interface conflicts and network roles. The [hook tests](../tests/openwrt/install.sh)
exercise installation, upgrade and offline image creation.

An owner-only restore checkpoint with 2,048 IPv6 rows and 253-character host
names filled a 2,048-row ring. In each of three fresh guest boots the
loopback HTTP reader returned 32
contiguous pages of 64 rows with no duplicate or missing sequence, a maximum
response of 35,973 bytes, correct IPv6 and host values, and a terminal empty
cursor. Direct ubus also passed a reverse-order filtered read. The old monolithic
`records` path was intentionally fed a 1,118,231-byte snapshot and timed out
with `-32003` and zero rows. This is the regression that `records_page`
avoids. The compatibility view still returned 256 rows.

The same guest replayed 1,895 synthetic flows. Raw status, direct ubus and
HTTP status retained all 130 service entries, 128 device entries, three
reasons and eight gap entries. The status response was 32,431 bytes before
transport framing and 32,468 bytes through HTTP. The status check used
maximum-width byte counters and verified that the output stayed valid JSON.

Across 96 page requests the median sampled peak RSS increase for rpcd was
248 KiB per request. From the start of each 32-page export, the three
observed peaks increased by 348, 352 and 356 KiB. All three oversized
single reads timed out with a median peak increase of 7,456 KiB.
These `smaps_rollup` samples can miss brief peaks and exclude the daemon,
the RPC command subprocesses, web server and browser. They measure this
fixture on x86-64 only. The [daemon page tests](../app/tests/pages.py)
also exercise concurrent writes, overwrite detection, stop and expiry.
