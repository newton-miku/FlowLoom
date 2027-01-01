# Resource budget

Choose the smallest profile that keeps up with the expected number of
concurrent connections and fresh handshakes. The packaged default is
`small`. An administrator selects the profile and restarts the service.
Memory or CPU pressure does not automatically change it.

## Configured limits

The kernel flow map and the daemon flow table each have the stated slot
count. The sample pool belongs to the daemon. Start and byte limits apply
per CPU per second to eligible TCP samples in `observe` mode.

| Profile | Flow slots per table | Sample slots | Starts per CPU/s | Prefix bytes per CPU/s | Maximum FLR size |
| --- | ---: | ---: | ---: | ---: | ---: |
| tiny | 1,024 | 32 | 8 | 8,192 | 1 MiB |
| small | 4,096 | 128 | 32 | 32,768 | 2 MiB |
| medium | 8,192 | 256 | 64 | 65,536 | 4 MiB |
| large | 65,536 | 1,024 | 256 | 262,144 | 12 MiB |

The [observer](../observer/flowloom_observer.c) also allocates a delivery
cache with two entries per flow slot. Each entry holds five 64-bit values.
That costs 80 KiB, 320 KiB, 640 KiB or 5 MiB respectively. The kernel
allocates a 64 KiB event ring, per-CPU scratch space and counters, plus
the flow map. The [daemon](../app/flowloomd.c) maps the FLR read-only.
An archive size cap limits the file that can be opened. It does not reserve
that much RAM at startup.

`count` mode disables handshake copies, application identification and the
daemon sample pool. The live observer still needs its links, maps, ring
and delivery cache. In either mode the detail timer controls a rolling
window whose default capacity is selected by the L0 plan. The compatibility
`records.json` view is always capped at 256 rows. A seven-day timer can
therefore overwrite earlier rows long before it expires. The paged browser
copies the current L0 window into one of up to three immutable L1 snapshots so
a read already in progress is not interrupted by new arrivals. The snapshots
are shared by unchanged first-page requests, released after five minutes of
inactivity and reclaimed when another reader needs a slot. Reclamation
prefers first-page-only views, then the least recently used view.
At the configured capacity, the three-view resident ceiling is
about 378 KiB per 256 rows or 23.625 MiB at 16,384 rows. A failed allocation
keeps existing cursors usable. Replacing a differently sized view can
briefly require one more array. L2 keeps 168 hourly buckets with known and
unknown flow counts and byte deltas, using 9,408 bytes. It carries no address
or hostname data. Expiry clears L0, L1 and L2 while aggregate service and
reason totals remain available.

## L0 detail plan

The daemon checks Linux `MemTotal` and `MemAvailable` at startup and again
when recording starts. It chooses the highest tier for which both conditions
hold. This choice is independent of the configured flow profile.

| MemTotal at least | MemAvailable at least | Recommended rows | Maximum rows |
| ---: | ---: | ---: | ---: |
| Any valid total | 32 MiB | 256 | 512 |
| 192 MiB | 48 MiB | 512 | 1,024 |
| 192 MiB | 80 MiB | 1,024 | 2,048 |
| 384 MiB | 128 MiB | 2,048 | 4,096 |
| 768 MiB | 192 MiB | 4,096 | 8,192 |
| 768 MiB | 384 MiB | 8,192 | 16,384 |
| 1.5 GiB | 768 MiB | 16,384 | 16,384 |

Below 32 MiB available memory or without a valid reading, the recommendation
and maximum are both 256. Below 16 MiB available, the next memory check
discards L1. New view allocations must leave 16 MiB available.
A valid reading below 8 MiB prevents a new lease and
ends an existing lease on the next 30-second check. The daemon releases the
rows and reports `detail_error=memory`. Fixed selections are capped at the
current maximum. On allocation failure the daemon halves the request down
to 256. A smaller successful allocation reports `detail_error=reduced`.
Recording is disabled if no allocation succeeds. These checks cannot
guarantee headroom when another process starts allocating memory. The maximum
is the recommended tier's next power of two, capped at 16,384, so automatic
selection remains conservative while a larger manual setting is available.

Check `flowloomd --l0-info` for the live recommendation, maximum and row size.
On the tested x86-64 build each row occupies 504 bytes. The raw array costs
126, 252, 504, 1,008, 2,016, 4,032 or 8,064 KiB for successive powers of two
from 256 through 16,384. Recording allocates it on demand. A filled array
already contributes to daemon RSS. The compatibility snapshot, allocator,
temporary files and RPC readers have separate costs.

## Paging measurements on Linux 6.6.142

The [paging test](../app/tests/pages.py) filled the automatically sized
L0 ring with synthetic IPv6 connections and 253-character hostnames.
Each x86-64 QEMU guest used the `small` profile, a RAM filesystem and
two virtual CPUs. The unchanged ring allowed both traversal directions
to share one L1 snapshot. RSS here covers the daemon only. It excludes
the observer, kernel and LuCI and does not measure three concurrent views.

| Guest RAM | L0 rows | Full ring RSS | RSS after browsing |
| ---: | ---: | ---: | ---: |
| 128 MiB | 256 | 904 KiB | 1,032 KiB |
| 256 MiB | 1,024 | 1,360 KiB | 1,868 KiB |
| 512 MiB | 2,048 | 1,868 KiB | 2,880 KiB |
| 1 GiB | 8,192 | 4,892 KiB | 8,932 KiB |
| 2 GiB | 16,384 | 8,924 KiB | 17,576 KiB |

## Earlier tests with an observer on Linux 6.6.142

Each measurement used an x86-64 QEMU guest with two virtual CPUs, a RAM
filesystem and no external NIC or disk. The harness created a veth pair
in a private network namespace, attached the actual TCX programs to one
end and waited for the observer heartbeat. The synthetic load went directly
to the daemon over AF_UNIX. The observer was attached and idle.

The harness enabled learning and detail recording, sent two more fragments
than there were sample slots, then sent twice the configured flow count
as synthetic final events. All four runs filled the detail window and
reported two excess sample requests. The table reports resident memory
after this load. The observed high-water marks matched those RSS readings.

### Automatic detail capacity with DNS visibility and catalogue v3

| Profile | Guest RAM / Linux MemTotal | Final events | Rows | Daemon RSS | Observer RSS | BPF map `memlock` in bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| tiny | 128 MiB / 94,664 KiB | 2,048 | 256 | 664 KiB | 1,508 KiB | 269,912 |
| small | 256 MiB / 223,496 KiB | 8,192 | 512 | 1,636 KiB | 1,752 KiB | 810,584 |
| medium | 512 MiB / 481,156 KiB | 16,384 | 1,024 | 3,008 KiB | 2,124 KiB | 1,531,480 |
| large | 1 GiB / 996,488 KiB | 131,072 | 2,048 | 14,608 KiB | 6,608 KiB | 11,624,024 |

DNS visibility reuses 16 bytes inside each 64-byte flow meter. The health
map adds eight 64-bit counters per possible CPU. Each two-vCPU guest
reported 128 more bytes of total BPF map charge than r11. The loader also
keeps a userspace copy of the per-CPU counters. Process RSS can vary by
several pages between runs and includes the catalogue change.

### Automatic detail capacity in r11

| Profile | Guest RAM / Linux MemTotal | Final events | Rows | Daemon RSS | Observer RSS | BPF map `memlock` in bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| tiny | 128 MiB / 94,664 KiB | 2,048 | 256 | 652 KiB | 1,548 KiB | 269,784 |
| small | 256 MiB / 223,492 KiB | 8,192 | 512 | 1,628 KiB | 1,752 KiB | 810,456 |
| medium | 512 MiB / 481,156 KiB | 16,384 | 1,024 | 3,004 KiB | 2,120 KiB | 1,531,352 |
| large | 1 GiB / 996,484 KiB | 131,072 | 2,048 | 14,604 KiB | 6,604 KiB | 11,623,896 |

### Historical fixed 256-row baseline at `b9e041b`

| Profile | Guest RAM / Linux MemTotal | Final events | Daemon RSS | Observer RSS | BPF map `memlock` in bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| tiny | 128 MiB / 94,664 KiB | 2,048 | 608 KiB | 1,488 KiB | 269,768 |
| small | 256 MiB / 223,496 KiB | 8,192 | 1,456 KiB | 1,784 KiB | 810,440 |
| medium | 512 MiB / 481,160 KiB | 16,384 | 2,576 KiB | 2,052 KiB | 1,531,336 |
| large | 1 GiB / 996,484 KiB | 131,072 | 13,684 KiB | 6,580 KiB | 11,623,880 |

RSS includes shared pages. The harness sums the kernel's `memlock`
estimates in `/proc/<pid>/fdinfo` once per distinct BPF map ID. Keep those
values separate from process RSS. Neither measure captures the full router
cost, including conntrack, kernel network buffers, LuCI, DNS services and
vendor acceleration state.

### Reproduce the workload

Use a disposable Linux environment with Python 3.12 or newer, iproute2,
veth, network namespaces and the [observer prerequisites](../observer/README.md).
From the repository root, build as a regular user and run the [memory
harness](../app/tests/memory.py) with the privileges needed for TCX.

```sh
make -C app all
make -C observer all bpf
sudo python3 -B app/tests/memory.py --observer --profile tiny
sudo python3 -B app/tests/memory.py --observer --profile tiny --detail-rows auto
```

Omit `--profile tiny` to run all profiles on the same host. To match the
table's RAM settings, run one profile per corresponding guest. Without
`--observer` the harness measures only the daemon. Its RSS assertions
apply to that process alone.

A separate [saturation test](../tests/observer/pressure.py) sends real UDP
over isolated veth devices. In the two-vCPU, 128 MiB guest, all 1,363
round trips succeeded. The `tiny` map admitted the first 1,024 flows and
reported 336 full-map events. All three subsequent flows were tracked after
idle expiry. The observer and daemon reported 1,540 KiB and 480 KiB RSS.
This test reads every `memlock` field without filtering by map ID. Its
file-descriptor total has a different scope from the table above.

## Choosing a profile on a router

The two historical baselines use the same version 2 catalogue. Profile limits,
software revisions and available memory all affect the measured RSS.
The live `stats.dropped` field counts observation events. It includes
`health.limited`, `health.table_full`, `stats.rejected` and other observer
losses such as ring-buffer and local delivery failures. It cannot establish
how many network packets were lost. Flow-table evictions and sample-pool
exhaustion are tracked separately. Check the diagnostics page for the
breakdown before changing a profile.

On a constrained 128 MiB device, start with `tiny` and check the available
memory and CPU under normal traffic. Use `count` first if only counters are
needed. Repeat in `observe` to size recognition. Track `table_full`,
`limited`, `sample_full`, evictions and missed updates before increasing
the profile. Check peak memory, packet rate, latency and throughput under
the actual firmware and workload.

Hardware-offloaded packets can bypass TCX. Compare visible totals with
independent interface and hardware counters. The observer cannot quantify
traffic it never saw. These tests do not establish line-rate performance
or offload coverage on a physical router.
