# FlowLoom policy control plane

`flowloom-policy` is an optional C11 controller for OpenWrt and Linux. The
controller compiles a small configuration into an nftables transaction and
per-WAN routing tables. The kernel forwards each packet without invoking the
controller. Installing the controller leaves forwarding unchanged until apply.

## Quick start

The example uses documentation addresses. Substitute the actual LAN subnet,
WAN devices and next hops. Check that the table IDs, rule priorities, four mark
bits and routing protocol ID 196 are free on the target before enabling it.

```text
lan br-lan 192.0.2.0/24
bypass 10.0.0.0/8
reserves 24 1000 11000
wan 1 primary wan0 198.51.100.1 198.51.100.2 0.0.0.0/0 10 1
wan 2 secondary wan1 203.0.113.1 203.0.113.2 0.0.0.0/0 10 3
probe 1 1.1.1.1 9.9.9.9
group dual balanced random 1:10:1 2:10:3
group backup main random 1:10:1 2:20:1
rule 4 * * udp 53 backup
service 7005 backup
fallback 4 * * tcp 443 dual
default dual
```

Run the read-only checks before applying anything.

```sh
make -C policy
./policy/flowloom-policy check policy/example.conf
./policy/flowloom-policy plan policy/example.conf
./policy/flowloom-policy ip policy/example.conf
./policy/flowloom-policy nft policy/example.conf
```

The Linux runtime requires root, nftables with inet tables, conntrack,
`numgen random`, interval and concatenated verdict maps, and full iproute2
(`ip-full` on OpenWrt). Configure routing, WAN addressing, forwarding,
firewall acceptance and any NAT separately. Enable probes only with a working
`ping -I DEVICE` implementation. The controller does not change offload flags.

## Choosing a path

Only original-direction traffic arriving through the configured LAN interface
from a configured LAN prefix participates. Explicit destination bypasses return
to regular routing. An established WAN decision restores the reserved packet
mark bits from conntrack, leaving other bits intact. Reply traffic returns
without applying a WAN mark.

For an undecided new connection the first applicable selection wins.

1. Explicit `rule` entries in configuration order.
2. A service learned for this client IP, destination IP, protocol and port.
3. `fallback` entries in configuration order.
4. The `default` group.

Keep catch-all rules in the fallback section if service learning should take
precedence. Learning cannot redirect an existing marked connection. It can only
influence a future connection matching the same four fields.

A balanced group selects healthy members of the matching IP family at the
lowest metric. A 1 to 3 weight split gives each eligible new connection a 25%
or 75% probability. Actual byte totals depend on flow sizes and durations.
A main group takes the first healthy member at the lowest metric. If none are
eligible, these groups return to normal routing. A block group always drops
matching new traffic, even while its listed WANs are healthy.

The compiler uses one verdict-map interval per eligible WAN, including for high
weights. Application learning uses concatenated keys and at most four verdict
maps across IPv4/IPv6 and TCP/UDP. nftables 1.0.9 accepts the constant mark
operations used for each WAN. The datapath uses no per-packet userspace work.

## Configuration reference

| Directive | Meaning |
| --- | --- |
| `lan IFACE PREFIX [OTHER_FAMILY_PREFIX]` | One LAN interface and one prefix per routed family. |
| `bypass PREFIX` | Destination prefix excluded from this policy. |
| `reserves SHIFT TABLE_BASE RULE_BASE` | Allocate four bits starting at SHIFT, table BASE + ID and priority BASE + ID. Defaults are 24, 1000 and 11000. |
| `mark 0 MASK` | Optional explicit mask. It must equal `15 << SHIFT`. |
| `wan ID NAME IFACE GATEWAY LOCAL PREFIX METRIC [WEIGHT]` | Full form. Give a numeric local address. Use `-` for an interface-only default or no extra prefix route. |
| `wan ID IFACE GATEWAY LOCAL PREFIX` | Short form. Defaults to metric 100 and weight 1. |
| `probe ID ADDRESS [ADDRESS ...]` | Up to four numeric addresses of the same family. Any successful response marks the line healthy on the next tick. Lines with no probes are assumed healthy. |
| `group NAME MODE random ID:METRIC:WEIGHT ...` | MODE is `balanced`, `main` or `block`. Member values set selection for this group. `sticky` is rejected. |
| `rule FAMILY SRC DST PROTO DPORT GROUP` | FAMILY is 4, 6 or *. Addresses are numeric IPs or prefixes. PROTO accepts tcp, udp, icmp, icmpv6 or *. A numeric port requires tcp or udp. |
| `service ID GROUP` | Match a positive numeric service ID from the learning snapshot. |
| `fallback FAMILY SRC DST PROTO DPORT GROUP` | Same syntax as a rule, evaluated after learned service matches. |
| `default GROUP` | Final selection. |

The optional WAN prefix installs a destination route to that prefix in the
WAN table. The family default prefixes `0.0.0.0/0` and `::/0` skip the extra
route. Group members use their own metric and weight, defaulting to 100 and 1
when omitted. Numeric IDs range from 1 to 14 for WANs. Interface names are
limited to 15 bytes, group names to 31. Limit configuration files to 64 KiB.

## Lifecycle and recovery

Run these commands with the same configuration used by the service.

| Command | Effect |
| --- | --- |
| `apply CONFIG` | Validate nftables first. Create only unoccupied routes and rules, then commit the owned table. Repeating apply on the same topology refreshes classification without duplicate route entries. |
| `reload CONFIG` | Require an active policy and identical saved routing topology. Replace classification in one nftables transaction. |
| `tick CONFIG` | Refresh probe results and remove expired leases. Rebuild only when health or active matches change. |
| `learn CONFIG < learn.txt` | Replace a snapshot of up to 1,024 leases. Changing only TTL does not reload nftables. |
| `status CONFIG` | Report local state age, health and interface byte counters as JSON. These counters include traffic outside the policy. |
| `stop CONFIG` | Require matching topology, then remove the marked table and precisely recorded routes and rules. |
| `stop` | Use the saved private topology, useful after a configuration change or partial cleanup. Repeating stop after success is safe. |

A learning line contains `CLIENT_IP DEST_IP PROTO DEST_PORT SERVICE_ID TTL`.
Only configured service IDs and TCP/UDP ports 1–65535 are accepted. TTL is in
seconds from 1 through 120. When stdin is a regular file, its age is deducted
from TTL. Files older than five seconds or dated in the future clear the
snapshot. Pipes use the supplied TTL. Passing an empty snapshot clears all
matches. Run tick periodically to remove expired matches even without a fresh
producer snapshot.

Mutating commands share a nonblocking lock in `/var/run/flowloom-policy`.
The private journal records route and rule additions as they succeed. Every
route uses `add` and protocol 196. A conflict aborts installation and rolls back
only completed actions. A failed cleanup keeps its journal for a later stop.
The controller never flushes a shared routing table. Use `stop` before changing
the LAN or WAN topology. Avoid deleting runtime files while a policy is active.

## Integration test

```sh
make -C policy
sudo sh tests/policy/netns.sh
```

The test requires a Linux host with network and mount namespaces, nftables,
iproute2, a C compiler, dummy and veth devices, and NAT support. It covers
invalid configuration, conflicting routes and rules, failed updates, recovery,
IPv6 syntax and lease expiry. A synthetic peer reports which WAN address
actually reached it. The test verifies late learning, connection affinity,
preservation of other mark bits, health failover and a weighted sample of
1,024 fresh UDP flows. This is a functional test. Measuring throughput and
hardware acceleration requires the target router.
