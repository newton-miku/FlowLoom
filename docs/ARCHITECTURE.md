# FlowLoom architecture

## Data path

LAN ingress and egress are the preferred observation boundary because it preserves the client identity before WAN NAT. A TCX observer updates fixed counters for every visible packet and emits only a bounded first-handshake record for eligible new connections. The observer always returns `TCX_NEXT`.

The policy path is independent. nftables first restores an existing conntrack mark. A new connection is classified by explicit rules, optional short-lived application learning and health state. The selected mark is mapped to an independent route table. A later parser result never changes the mark of an existing conntrack entry.

## Module boundary

The application recognition engine is the core module. It can run without the
policy controller and without changing the router's forwarding path. The policy
controller is an optional consumer that turns stable recognition results into
connection marks and route-table choices.

## Process boundary

`flowloom-observed` owns BPF link and map file descriptors. `flowloom-engine` is
a bounded, privilege-separated consumer. `flowloom-policy` is optional and is
the only writer for its reserved mark mask and route tables. If it is absent,
recognition remains usable for statistics and external policy consumers.
`rpcd` exposes snapshots through LuCI. No component opens a WAN-facing
administration port.

## Resource profiles

| profile | active flows | handshake slots | domain index | identification budget |
| --- | ---: | ---: | ---: | ---: |
| tiny | 1,024 | 32 | 10,000 | 4 MiB |
| small | 4,096 | 128 | 10,000 | 8 MiB |
| medium | 8,192 | 256 | 50,000 | 16 MiB |
| large | 65,536 | 1,024 | 100,000 | 64–80 MiB |

These are budgets, not claims about every firmware. The runtime should select a lower profile when `/proc/meminfo` low-watermark or CPU pressure crosses the configured threshold. Detailed records are the first feature to shed.

## Hardware acceleration

FlowLoom does not disable hardware forwarding by default. A platform adapter must report the actual offload state separately from software observations. A connection that bypasses the selected observer is counted as a visibility gap, never silently removed from the denominator. A platform may choose a lower observation level if maintaining hardware acceleration is more important than full handshake visibility.

## Compatibility

The public rule format is compiled offline into a read-only index. Runtime code does not require Python, protobuf, a JavaScript engine or a regular-expression engine. OpenWrt integration is a package wrapper around the same C binaries.
