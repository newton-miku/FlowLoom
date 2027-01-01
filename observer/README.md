# FlowLoom TCX observer

The Linux observer attaches two unpinned TCX links per Ethernet LAN
interface. One to four independent interfaces share a single BPF object,
flow map, ring buffer and sampling budget. Every path returns `TCX_NEXT`.
The programs do not change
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
socket and comma-separated list of LAN devices for the observer. Select
one observation point per independent LAN. Do not start a duplicate instance
if OpenWrt procd already owns the links.

```sh
sudo ./app/flowloomd --state-dir /var/run/flowloom --interface br-lan,br-iot \
  --rules engine/build/services.flr --profile small --mode observe
```

```sh
sudo ./observer/flowloom-observer --object observer/observe.bpf.o \
  --interface br-lan,br-iot --socket /var/run/flowloom/events.sock \
  --profile small --mode observe
```

The default profile is `small` and the default mode is `observe`. In that
mode only new TCP handshakes on ports 443 and 853 are eligible for TLS
sampling. Add `--http` to **both** commands to opt into port 80. The prefix
can include private HTTP headers and data. Use `--mode count` on both
processes for counters without application recognition. This disables
payload sampling in the kernel even if `--http` is also present. Flow
addresses, ports and byte totals still pass to the daemon.

### Several LANs

Use separate routed LANs. Keep WANs, bridge members and parent/child
combinations out of the same list. The OpenWrt adapter checks topology
before startup. The CLI checks syntax and duplicate names or interface
indices. A missing interface fails startup. A changed ifindex causes the
observer to close every link. Multi-LAN mode disables learning because
the lease format cannot express a LAN scope.

Ingress creates the client-side meter. An ordinary return packet on
egress updates the same meter. When a packet crosses two selected LANs,
the ingress observation accounts for it. The duplicate egress records
the destination LAN on the originating meter. A reverse packet on that
LAN can then update the original downlink bytes and handshake state.
Matching a reversed tuple alone is insufficient. This assumes a visible
ingress ifindex and a stable tuple and VLAN across the router. Translation
between LANs, overlapping routed subnets, asymmetric paths and hardware
offload can prevent correlation. Use a single observation point when
those assumptions do not hold.

## Resource limits

| Profile | Flow slots | Sample starts per CPU per second | Prefix bytes per CPU per second |
| --- | ---: | ---: | ---: |
| tiny | 1,024 | 8 | 8,192 |
| small | 4,096 | 32 | 32,768 |
| medium | 8,192 | 64 | 65,536 |
| large | 65,536 | 256 | 262,144 |

Each flow is keyed by interface, VLAN, address family, transport, client
and remote IPs and ports. Each generation has a cookie and monotonic start
time. The observer waits up to four seconds from a new eligible SYN for
a valid SYN-ACK. Ordinarily it waits up to three seconds from that SYN
for the first client fragment. Once the first fragment arrives, sampling
ends 750 ms later, with a minimum of one second and maximum of three
seconds from the SYN. A valid SYN-ACK after 2.25 seconds instead fixes
the deadline at 750 ms from that reply or four seconds from the SYN,
whichever comes first. Retransmissions cannot extend the deadline.
Connections first seen midstream cannot enter this sampling path.

The kernel samples only
the first 4,096 positions of the client byte stream. It sends at most 12
fragments and 8,192 bytes per flow including retransmissions. Each copy
also counts against the per-CPU byte limit. The daemon checks every overlap
and counts identical positions only once. The first fragment must acknowledge
the SYN-ACK exactly. Later ACKs can advance within observed server data,
including across sequence-number wrap. For UDP, endpoint metadata,
counters and a request kind can leave the kernel. The UDP/53 and UDP/3478
checks below read only fields in fixed headers.

The observer owns a 64 KiB kernel event ring, one scratch value per possible
CPU, a fixed-size hash map and a bounded userspace delivery cache. The cache
has twice as many entries as the flow map and stores no payload. Each lookup
uses the cookie and start time and checks up to 64 buckets with an odd
stride. This spreads collisions across the table and limits work per lookup.
Map key and value sizes alone exclude allocator overhead. Benchmark the chosen
kernel, CPU count, daemon and rule image together when sizing a router.

The loader drains fragments as they arrive. Once per second it aggregates
all possible CPU counters and scans flow maps in locked batches of up to
64, with a locked single-entry fallback. At least 100 ms after the sampling
deadline (1.1 seconds from the start at the earliest), it publishes a
`final` event to close classification. Later byte changes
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

## DNS visibility

Two design references inform this metric. [dnstrack](https://github.com/chenjiandongx/dnstrack/blob/c4dbcb1bcca0c9a8d6fe3145fb3afcfca2c080cf/pcap.go)
tracks requests and replies by transaction ID and device.
[packetd](https://github.com/packetd/packetd/blob/aa14ed572c5094107b4e2d63755e89dc87cf3c42/connstream/udp.go)
keeps UDP stream state across datagrams so a reply can complete a round trip.
FlowLoom confines the transaction ID to an existing flow and bounds the
pairing window. Neither project is a runtime dependency.

In `observe` mode, UDP/53 reads the transaction ID, flags and question
count. The diagnostic does not read question names or answers, emit DNS
payloads, store resolver mappings, select WANs or infer applications. The
ordinary endpoint classifier can still recognize the DNS provider from
the destination address, transport and port. Standard detail recording,
when enabled, retains that endpoint like any other flow.

The observer keeps a single transaction slot inside each UDP flow's unused
TCP sequence storage. A response can match only the same scoped tuple and
ID within three seconds. Overlapping requests and immediate ID reuse are
ambiguous. An ambiguous slot stays blocked until a full window has passed
without another accepted request. This deliberately undercounts matches
on multiplexed sockets. A reply with an error code can match. A match
only measures packet visibility.

`status.dns` contains cumulative counters for this observer. `requests` and
`responses` cover accepted datagrams. `matched` and `unmatched` partition
responses. `ambiguous` counts requests excluded from pairing. `timeout`
counts pending requests with no matching visible reply before the deadline,
including silent flows found by the normal meter scan. It can lag by a
scan and a heartbeat. A late reply is unmatched. `filtered` includes
direction mismatches, unsupported opcodes, truncated messages, question
counts other than one and requests without map capacity. `malformed`
covers limited header and minimum-length checks. No validation of the
question or response body is attempted. `count` mode skips the DNS read,
omits the DNS health fields and exposes zero counts with `enabled=false`.

## STUN and TURN request headers

In `observe` mode, only the first visible uplink datagram of a new UDP/3478
flow can establish a request kind. The kernel reads eight bytes if the
payload fits a 20-byte header. It checks the complete message type,
magic cookie, four-byte alignment and exact payload length following
[RFC 8489 §5](https://www.rfc-editor.org/rfc/rfc8489#section-5).
It recognizes Binding and four [TURN methods](https://www.rfc-editor.org/rfc/rfc8656#section-17)
in request form. Allocate, CreatePermission and ChannelBind also need
space for their mandatory attributes. Generic Binding and TURN headers
alone cannot identify an application. A reply or a later packet cannot
upgrade this observation. `count` mode skips both checks below.

For a Binding request with exactly 40 payload bytes, the kernel compares
16 additional bytes at offset 20 with the fixed attribute layout of
[Tailscale's STUN request](https://github.com/tailscale/tailscale/blob/main/net/stun/stun.go).
SOFTWARE must contain exactly `tailnode` and the next attribute must be
a four-byte FINGERPRINT. The transaction ID and CRC value are skipped.
This format match (`stun_software`) still counts as a Binding request in
the protocol breakdown.

For other UDP traffic with source or destination port 41641, except
destinations 53 and 3478, the first visible uplink datagram can match
[Tailscale disco](https://github.com/tailscale/tailscale/blob/main/disco/disco.go).
The kernel reads only the six-byte magic after checking for at least
80 payload bytes, enough for the wrapper, authentication tag and inner
message header. The key, nonce and encrypted contents are skipped.
This match (`disco_magic`) counts as `tailscale_disco`. An ordinary
WireGuard packet or port number alone cannot identify Tailscale.

Both signatures identify a wire format. They do not authenticate a sender,
verify a session, or create a routing lease. The daemon checks the active
catalogue for service 1005 named Tailscale before assigning the application.

The request kind occupies unused TCP sequence storage in the existing
64-byte meter. UDP events require `issued=0` for evidence. Exact `flags`
values 1, 2 and 3 on destination 3478 represent Binding, TURN control and
tailnode Binding respectively. Value 4 is reserved for a disco match on
the eligible tuples above. The kernel's TCP sampling flags remain separate.
No UDP payload is sent to userspace.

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

The routed test uses three anonymous network namespaces and two veth pairs
to check both directions and exact UDP packet and byte totals. The
single-LAN tests use two namespaces and one pair. There is no default route
or host-side veth.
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
