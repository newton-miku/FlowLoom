# FlowLoom policy control plane

`flowloom-policy` is a small C11 control-plane program for OpenWrt and Linux. It compiles administrator rules into nftables connection marking and Linux policy-routing previews. The forwarding path does not call a script or wait for application recognition.

## Configuration

```text
lan br-lan 192.0.2.0/24
wan 1 wan0 198.51.100.1 198.51.100.2 0.0.0.0/0 10 1
wan 2 wan1 203.0.113.1 203.0.113.2 0.0.0.0/0 10 1
probe 1 1.1.1.1 9.9.9.9
group dual balanced random 1:10:1 2:10:1
group backup main random 1:10:1 2:20:1
rule 4 * * tcp 443 dual
service 7005 dual
default backup
```

- `wan ID NAME IFACE GATEWAY LOCAL SOURCE_PREFIX [metric] [weight]`（简写形式 `wan ID IFACE GATEWAY LOCAL SOURCE_PREFIX` 也可）
- `group NAME MODE SELECT MEMBERS...` where `MODE` is `balanced`, `main`, or `block`, `SELECT` is `random` or `sticky`, and a member is `ID:metric:weight`. A `block` group always drops matching new traffic, including when all members are unhealthy. Other groups return to the normal routing path when no member is healthy.
- `rule FAMILY SRC DST PROTO DPORT GROUP` with family `4`, `6`, or `*` and wildcard `*` for address/protocol/port. `fallback` uses the same syntax and is placed after ordinary rules.
- `service ID GROUP` stores a service-learning target. Learning only affects later connections through a separate adapter.
- Names are ASCII letters, digits, `_`, `-`, or `.`, up to 31 bytes. IDs are 1–14. The complete file is limited to 64 KiB.

The generated mark is `(wan_id << shift) & mask`, with the default reservation `0x0F000000`. Use `reserves SHIFT TABLE_BASE RULE_BASE` to change it after checking ownership.

## Commands

- `check CONFIG` validates syntax, references, mark reservation and member ranges.
- `plan CONFIG` prints the parsed plan.
- `nft CONFIG` prints the nftables transaction. It restores an existing conntrack mark before classifying only an undecided new connection. Rules are ordered as written, then the explicit default group.
- `ip CONFIG` prints per-WAN route tables and `ip rule` entries.
- `apply CONFIG` or `reload CONFIG` runs `nft -f` through `fork`/`exec`, records a small local state file, and never invokes a shell. `reload` requires the WAN/interface/table/mark topology hash to remain unchanged and leaves existing ip rules and routes untouched.
- `stop` removes only the `inet flowloom` table and the local state file.
- `tick CONFIG` refreshes health probes and the state heartbeat. Expired learning leases are removed atomically. If health or lease state changed while the policy is active, nftables is rebuilt once, so callers do not need a separate reload.
- `learn CONFIG` reads the same `CLIENT_IP DEST_IP PROTO DEST_PORT SERVICE_ID TTL` lines emitted by the engine `learn.txt` snapshot, validates service IDs and bounds, and atomically replaces a bounded local lease file. When active it refreshes nftables once. Existing connections keep their conntrack mark.
- `status CONFIG` emits JSON with active state and per-interface byte counters.

Apply and stop require root and nftables. The target baseline is nftables 1.0.9 or newer with `inet` tables, conntrack marks, `numgen random`, and verdict maps. `ip-full` is needed to consume the route preview. Health and byte counters are intentionally reported separately from hardware offload counters.
