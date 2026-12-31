# Verification policy

Every release records the compiler, target architecture, kernel capability probe, selected resource profile, observer interface, hardware-offload state, and rule generation. Synthetic tests cover fragmented and reordered handshakes, conflicting overlaps, ECH outer-only handling, shared domains, public DNS endpoint grouping, late-learning boundaries, route-mark preservation and failed reload rollback.

A hardware report must separately measure forwarding throughput, P99 LAN latency, CPU busy, memory high-water mark, hardware-offload hit rate, visible connection count, first-evidence availability, service precision, effective coverage, and event loss. No one number may be used to hide hardware-bypass traffic.

The isolated test harness is intentionally separate from deployment. It uses disposable network namespaces or QEMU RAM guests and never mounts a host filesystem or uses an external NIC.
