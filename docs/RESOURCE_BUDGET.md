# Resource budget

FlowLoom keeps the forwarding path in the kernel. User space stores a bounded
flow table, a bounded handshake sample pool and a read-only memory mapping of
the FLR catalogue. The figures below are allocation ceilings for the default
profiles. They exclude the kernel's BPF maps and conntrack table.

| profile | flow slots | sample slots | user-space budget | intended device |
| --- | ---: | ---: | ---: | --- |
| tiny | 1,024 | 32 | about 4 MiB | 128 MiB routers with other services |
| small | 4,096 | 128 | about 8 MiB | 256 MiB routers |
| medium | 8,192 | 256 | about 16 MiB | 512 MiB routers |
| large | 65,536 | 1,024 | about 64–80 MiB | x86-64 or 1 GiB+ ARM64 |

The current public catalogue is 35,951 bytes in FLR form. It is mapped read
only and is shared by readers after a rule-generation update. A detail record
is written only while the administrator's detail timer is active. When that
timer reaches zero the rows are cleared, while anonymous service and reason
totals remain available.

The observer has independent per-CPU start and byte budgets. When either is
exhausted it returns `TCX_NEXT` and marks the connection as limited. It never
waits for user space and never copies more than the configured handshake
prefix. A hardware-offloaded packet that never crosses the selected observer
hook is counted as a visibility gap, not fabricated as an identified flow.

For acceptance on a target router, record RSS, BPF map sizes, conntrack count,
CPU busy, packet rate and hardware-offload hit rate at each profile. The
repository's Windows tests validate bounded allocation logic and the isolated
Linux CI validates policy syntax. Real router measurements remain hardware
specific and must be collected before enabling a profile permanently.

### Linux 6.6 measurement

The following values were measured in a no-disk QEMU guest with Linux 6.6.142, two virtual CPUs and real TCX attachment. The daemon was filled with twice the configured flow count and the observer used the real BPF maps. RSS is process resident memory. memlock is the BPF map estimate reported by proc fdinfo and must not be added to RSS as if it were a second physical allocation.

| profile | guest RAM | daemon RSS | observer RSS | BPF map memlock |
| --- | ---: | ---: | ---: | ---: |
| tiny | 128 MiB | 608 KiB | 1,544 KiB | 264 KiB |
| small | 256 MiB | 1,448 KiB | 1,768 KiB | 791 KiB |
| medium | 512 MiB | 2,568 KiB | 2,092 KiB | 1,495 KiB |
| large | 1 GiB | 13,652 KiB | 6,576 KiB | 11,351 KiB |

These are software-path measurements under synthetic load. They exclude conntrack, kernel networking slabs, LuCI, dnsmasq and vendor acceleration buffers. A 128 MiB device should start with tiny and count mode if its firmware has little free memory. A target router must still be measured with its own kernel, CPU count and hardware-offload configuration.
