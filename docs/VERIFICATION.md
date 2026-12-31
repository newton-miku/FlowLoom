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
