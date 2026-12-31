# FlowLoom TCX observer

The Linux observer attaches two unpinned TCX links to one Ethernet LAN
interface. Ingress is the client-to-network direction and egress is the
return direction. Every path returns `TCX_NEXT`. The programs do not change
the packet, mark, routing tables, firewall or offload configuration. Closing
the links detaches the observer, including when initialization fails partway.

## Build and run

Use a Linux kernel with TCX (upstream since 6.6), BPF syscall, hash-map
spin locks, ring buffers and network classifier support. The loader needs
libbpf with `bpf_program__attach_tcx` (libbpf 1.3 or later) and permission
to load BPF programs and manage the selected interface. Build with a C11
compiler, clang with its BPF backend, libbpf development headers, libelf and
zlib. The freestanding object uses its own BTF for map definitions. Keep
`-g` when compiling. It needs no vmlinux.h or CO-RE relocations.

From the repository root on a trusted Linux host, build as a regular user.

```sh
make -C app all
make -C observer all bpf
```

The default BPF byte order matches the build machine. For cross builds use
`BPF_TARGET=bpfel` or `BPF_TARGET=bpfeb` as appropriate, with a distinct
`BPF_OBJECT` output or a clean build. The source check and delivery-cache
tests need Python 3 and a C11 compiler. They also run on Windows/MinGW.

```sh
make -C observer check test-cache
```

Run the daemon first. In a second terminal, use the same profile, mode,
socket and actual LAN device for the observer. Pick a single point where both
directions of each connection are visible. Do not start a duplicate instance
if OpenWrt procd already owns the links.

```sh
sudo ./app/flowloomd --state-dir /var/run/flowloom --interface br-lan \
  --rules engine/build/services.flr --profile small --mode observe
```

```sh
sudo ./observer/flowloom-observer --object observer/observe.bpf.o \
  --interface br-lan --socket /var/run/flowloom/events.sock \
  --profile small --mode observe
```

The default profile is `small` and the default mode is `observe`. In that
mode only new TCP handshakes on ports 443 and 853 are eligible for TLS
sampling. Add `--http` to **both** commands to opt into port 80. The prefix
can include private HTTP headers and data. Use `--mode count` on both
processes for counters without application recognition. This disables
payload sampling in the kernel even if `--http` is also present. Flow
addresses, ports and byte totals still pass to the daemon.

## Resource limits

| Profile | Flow slots | Sample starts per CPU per second | Prefix bytes per CPU per second |
| --- | ---: | ---: | ---: |
| tiny | 1,024 | 8 | 8,192 |
| small | 4,096 | 32 | 32,768 |
| medium | 8,192 | 64 | 65,536 |
| large | 65,536 | 256 | 262,144 |

Each flow is keyed by interface, VLAN, address family, transport, client
and remote IPs and ports. Each generation has a cookie and monotonic start
time. In the first second of an eligible handshake the kernel samples only
the first 4,096 positions of the client byte stream. It sends at most 12
fragments and 8,192 bytes per flow including retransmissions. Each copy
also counts against the per-CPU byte limit. The daemon checks every overlap
and counts identical positions only once. The first fragment must acknowledge
the SYN-ACK exactly. Later ACKs can advance within observed server data,
including across sequence-number wrap. UDP contributes counters and
endpoint metadata only. No UDP application payload is copied.

The observer owns a 64 KiB kernel event ring, one scratch value per possible
CPU, a fixed-size hash map and a bounded userspace delivery cache. The cache
has twice as many entries as the flow map and stores no payload. Each lookup
uses the cookie and start time and checks up to 64 buckets with an odd
stride. This spreads collisions across the table and limits work per lookup.
Map key and value sizes alone exclude allocator overhead. Benchmark the chosen
kernel, CPU count, daemon and rule image together when sizing a router.

The loader drains fragments as they arrive. Once per second it aggregates
all possible CPU counters and scans flow maps in locked batches of up to
64, with a locked single-entry fallback. After a 1.1-second grace period
it publishes a `final` event to close classification. Later byte changes
produce cumulative `meter` events for the same generation. A quiet flow
does not send repeated counters. The observer waits up to ten seconds for a
daemon socket that is still being created, then exits with a socket error.
Signals interrupt this wait promptly.
If it disappears later the observer retries on subsequent ticks and resends
finals from the surviving map. Previously consumed fragments are unavailable
after a daemon restart.

Inactive entries expire after 2 seconds for closed TCP, 120 seconds for
other TCP and 30 seconds for UDP. A full map shortens the last two timeouts
to 30 and 3 seconds for a short recovery interval. An undelivered update
gets up to 3 additional seconds before removal. The loader rechecks the
generation and last activity before deleting an expired entry. A packet can
still race the final lookup and deletion. Table saturation, generation
replacement, lost samples, cache eviction and socket congestion can all
reduce accuracy. Forwarding continues independently.

## Visibility and verification

The parser accepts Ethernet with up to one VLAN, IPv4 and IPv6 with a
direct TCP or UDP header. IP fragments, nested VLANs and IPv6 extension
chains are outside this parser. Counters reflect the skb lengths the hooks
actually saw. Hardware forwarding can bypass these hooks. Packet
segmentation and coalescing can also change packet and byte totals. Do not
treat these counters as billing data, and check observed traffic against
interface counters on each target router.

For the live test, build above and use Python 3 with iproute2, veth,
network namespaces and the privileges needed for TCX. The shipped
`engine/build/services.flr` must be present.

```sh
sudo python3 -B tests/observer/netns.py
```

The test uses two anonymous network namespaces, a private temporary state
directory and one veth pair. There is no default route or host-side veth.
Both public DNS addresses terminate inside the isolated server namespace.
The test checks IPv4 and IPv6 ingress and egress, HTTP Host, a synthetic TLS
ClientHello, UDP port 53 endpoints, subsequent bytes on an open connection,
independent daemon and observer restarts and the absence of payload events
in count mode. Missing kernel capabilities fail the test.

For a bounded saturation and recovery check, run

```sh
sudo python3 -B tests/observer/pressure.py
```

It sends 1,363 isolated UDP round trips against the `tiny` profile. The test
pauses the loader during the burst while TCX stays attached. Of the first
1,360 flows, 1,024 must fit and 336 must increment `table_full`. All three
new tuples must be tracked after idle entries expire. The test checks the
UDP replies, byte totals, orphaned and rejected events. It also prints RSS
and available BPF memory charges. These checks cover saturation and recovery.
Router throughput and memory usage still need measurements on target hardware.
