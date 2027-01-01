# FlowLoom architecture

FlowLoom observes connections at one to four independently configured LAN
interfaces. Routing is optional.
Both forwarding and WAN selection run in the kernel. User space processes
samples and updates policy without holding packets for a verdict.

## How a connection is handled

1. **Count visible traffic.** Two TCX programs on each selected LAN interface see
   client traffic before WAN source NAT and replies on their way back.
   They parse Ethernet, up to one VLAN, and IPv4 or IPv6 with a direct TCP
   or UDP header. Every path returns `TCX_NEXT`. The programs leave packet
   contents, marks and forwarding settings unchanged.
2. **Choose an exit.** With policy active, nftables restores the reserved
   mark bits for eligible original-direction traffic with an existing WAN
   decision. For a new eligible connection, selection checks explicit rules,
   learned services, fallback rules and the default group in that order.
   An assigned WAN mark selects a routing table and is saved in conntrack.
3. **Collect evidence.** In `observe` mode the observer samples TCP 443
   and 853, plus TCP 80 when HTTP is enabled. It checks the handshake
   sequence numbers and samples the first 4,096 client byte positions.
   Up to 12 fragments and 8,192 copied bytes including overlaps allow the
   daemon to compare retransmissions. Per-CPU limits still apply. UDP
   contributes endpoint metadata, counters and fixed-header diagnostics.
   The daemon can identify a known DNS provider by IP, protocol and port
   without learning which name the client queried. It can also accept a
   bounded STUN/TURN request kind or an exact Tailscale first-datagram
   signature. The latter is a catalogue match only and cannot create a
   learning lease. UDP port hints remain independent of application
   attribution.
4. **Finish classification.** A new eligible SYN waits up to four seconds
   for a valid SYN-ACK. Normally the first client fragment must arrive by
   three seconds. A SYN-ACK after 2.25 seconds allows up to another 750 ms
   from that reply, capped at four seconds from the original SYN. The
   [observer](../observer/README.md#resource-limits) freezes the deadline
   on the first fragment. A periodic scan issues the `final` event at
   least 100 ms after the deadline. The daemon checks fragment
   sequence and overlap before matching TLS SNI or HTTP Host. Later
   cumulative `meter` updates change the byte counts for that generation.
   Missing or conflicting evidence can leave the connection unknown.
5. **Use evidence on future connections.** Optional learning publishes
   short-lived matches. A matching new connection can use a service policy
   after the monitor imports the snapshot. A late result leaves an existing
   connection on its chosen WAN.

For example, an HTTPS connection can take WAN 1 under the default rule.
Its ClientHello arrives after the SYN has already been routed. If learning
is enabled and the service is eligible, a later connection from that client
to the same server and port can take WAN 2. The first connection stays on
WAN 1. An explicit rule can take priority over the learned choice.

## Isolation and failure handling

The flow key includes the LAN interface index, VLAN, address family,
transport, both addresses and both ports. A cookie and monotonic start
time distinguish reused tuples. The daemon keeps handshake bytes separate
for each generation. It does not assign hostnames by device and timestamp.

`flowloom-observer` owns the unpinned BPF links and maps. It sends local
datagrams to `flowloomd`, which owns the rule image and snapshots.
The OpenWrt package launches them as separate procd instances under the
same default account. The state directory uses mode `0700` and the socket
uses `0600`. The package does not drop the daemon to a dedicated user.

All selected interfaces share one set of map, sample and detail limits.
For multiple LANs, device counters and detail filters distinguish equal
IP addresses by the observing interface index. Learning is disabled because
the policy lease format has no observation interface. Explicit policy
rules remain available. OpenWrt rejects WAN and mixed links, duplicate
choices and parent/child overlap. Bridge members and unclassified links
can be selected individually. Independent LAN VLANs sharing a physical
parent are eligible together.

Closing the observer links detaches the programs. If the daemon restarts,
the observer can reconnect and send finals for surviving flows. It cannot
reconstruct consumed handshake fragments. If the policy monitor exits,
installed kernel rules can remain active until a successful cleanup.
See [module boundaries](MODULES.md) for each component's responsibilities.

## What the counters cover

Hardware forwarding can bypass the selected TCX hooks. FlowLoom leaves
offload settings alone. The [OpenWrt WAN meter](OPENWRT.md#physical-wan-reference)
reads independent physical port counters, which may include offloaded bytes.
It cannot attribute those bytes to applications or quantify the bypass alone.
A visible handshake can identify a flow even if later bytes never reach
the hooks. A completely bypassed flow contributes neither a known nor an
unknown result.

The observer's packet and byte counters include supported traffic even
when the flow map is full. Service totals start with the first successful
classification and grow with later meter updates. Unsupported packet
formats, missing events, map pressure,
segmentation and offload can all affect comparisons with interface counters.
Use simultaneous measurements on the target device to judge coverage.
The dashboard divides recognized bytes by the sum of `accounted_up_bytes`
and `accounted_down_bytes`. For each direction the service totals plus unknown
bytes must equal the accounted bytes. Missing data, inconsistent totals,
a zero denominator or count mode leave the percentage blank. Protocol hints,
TCX interface counters and physical WAN bytes are separate measurements.

## Runtime choices

The packaged defaults use `small` and `observe`. HTTP sampling, learning
and detailed records start disabled. `count` disables payload collection
and identification while keeping endpoint and byte counters. Both live
modes need a working observer. The configured profile stays fixed until
restart. See [resource limits and measurements](RESOURCE_BUDGET.md) and
the [observer requirements](../observer/README.md).
