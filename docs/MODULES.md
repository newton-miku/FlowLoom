# Module boundaries

The recognition core runs independently of the policy controller and LuCI.
It needs no nftables rules, conntrack marks, mwan3 or JavaScript runtime to
identify applications. The optional modules consume local snapshots.

## Recognition core

| Component | Responsibility | Interface |
| --- | --- | --- |
| [Observer](../observer/README.md) | Own the TCX links, count supported packets, sample eligible handshakes and inspect bounded UDP headers | A BPF ring buffer carries fragments. The loader scans flow maps and sends local events. No UDP payload is exported. |
| [Engine](../engine/include/flowloom_fl.h) | Parse TLS SNI and HTTP Host, look up domains and endpoints | The C API returns a status, service and rule IDs, evidence, a reason and learning eligibility. |
| [Daemon](../app/README.md) | Reassemble each generation, call the engine, retain bounded counters and publish snapshots | One JSON event per AF_UNIX datagram at runtime or per input line during replay. |
| [WAN meter](OPENWRT.md#physical-wan-reference) | Measure dedicated physical WAN ports independently on OpenWrt | Read switch or netdev counters and publish a local snapshot for `wan_status`. |

The observer sends `health`, `fragment`, `final` and `meter` events to the
daemon. A fragment can contain sensitive handshake bytes, including HTTP
headers if enabled. Raw fragments stay out of the published snapshots. UDP
request kinds and strict discovery signatures travel as a bounded event flag
only. They never carry the inspected UDP bytes. Each flow event includes the
connection tuple. Classification requires no network request.

The daemon maps and validates the selected ruleset at startup. The bundled
copy is `/usr/share/flowloom/services.flr`.
This FLR archive contains service metadata, endpoint rules and a DIDX domain
index. Failed validation disables recognition while counters remain usable.
The [signed updater](OPENWRT.md#optional-rule-updates) can activate a compatible
image via SIGHUP. The daemon keeps the old mapping on a failed reload. Never
truncate a mapped file in place.

### Local snapshots

The default directory is `/var/run/flowloom`. Each file is replaced atomically.
Readers should allow for different files to represent adjacent updates.

| File | Contents |
| --- | --- |
| `catalog.json` | Service IDs, names, categories and learning eligibility from the opened archive |
| `wan.json` | Physical WAN totals for the local day and current meter run |
| `status.json` | Observer heartbeat, aggregate counters, service totals, protocol hints, device aliases and unknown reasons |
| `clients.tsv` | Private per-run mapping from aliases to client addresses and, for multiple LANs, interface indices |
| `records.json` | Compatibility snapshot of the newest 256 detail rows while the timer runs |
| `records.sock` | Owner-only local daemon socket for bounded page requests |
| `detail.restore` | Optional one-shot TSV checkpoint created by an administrator during a controlled single-LAN upgrade |
| `learn.txt` | Short-lived service matches with client and destination addresses, protocol, destination port and remaining lifetime |

`records_page` copies the active L0 ring into a bounded immutable L1 browse
snapshot when a new first page is requested. It filters that snapshot by
scope, service IDs, client addresses and text, and returns up to 64 rows within
64 KiB. Each request scans at most 512 rows, so an empty page can still have
a continuation cursor. The first cursor is empty for newest first or
`oldest` for an export. Preserve the filters across subsequent pages.
Sequence numbers are decimal strings. The cursor contains a private snapshot
token, the captured sequence range and the filter hash. New arrivals and meter
updates continue to change L0 while an existing browse remains stable.
The first page supplies a `resume` cursor for returning to the same view.
L1 can share an unchanged snapshot and supports up to three views. Idle views
expire after five minutes. At capacity, first-page-only views are reclaimed
before active traversals, least recently used first. The daemon reports
`expired` when the lease or epoch ended and `stale` for a cursor from a
reclaimed view. `gap` remains false for compatibility.

L2 keeps up to 168 hours of network-wide known and unknown flow counts and
byte deltas in RAM. An empty cursor with no service or client filter returns
these totals in `hours`. They contain no addresses or names and survive L0
wraparound. Stopping, expiry and restart clear all three layers.

The supervisor does not create a checkpoint automatically. A valid
`detail.restore` is a private regular file owned by the daemon account,
with one link, a supported header, a live deadline and no outstanding
detail request. Restore deducts elapsed time, retains the newest rows
within capacity and accounts for discarded rows. It leaves aggregate
statistics and the live flow table untouched. A multi-interface daemon
rejects the single-LAN format. Ensure a failed start has left no checkpoint
before retrying after a stopped or expired recording.

Detail recording and service learning have independent switches. An enabled
learning snapshot can contain IP addresses even when detail recording is off.

## Optional policy controller

[The controller](../policy/README.md) installs nftables rules, reserved
conntrack mark bits, policy-routing rules and per-WAN routes after explicit
activation. The monitor imports learning snapshots and runs configured
health probes. The administrator supplies WAN addressing, forwarding,
firewall acceptance and NAT. A successful policy stop removes the owned
routing state while recognition continues.

With one LAN, the daemon emits at most 256 leases for eligible untagged IPv4
TCP traffic on ports 80, 443 and 853. A lease lasts at most 60 seconds
from the daemon's first event for the flow. The key omits the client source
port so another connection can match. Conflicting observations can suppress
the match. Endpoint-only labels are excluded. The policy reader accepts a
broader input format, including IPv6, for external producers.

A balanced group chooses among healthy members at the lowest eligible
metric. Weights govern the probability for each new connection. Two long
downloads can land on one WAN even with equal weights. A main group prefers
the first eligible member at the lowest metric. A block group drops matching
new traffic. See [connection handling](ARCHITECTURE.md) for rule precedence.

## OpenWrt packages

| Package | Direct dependencies in the [package Makefile](../openwrt/Makefile) | Installed functionality |
| --- | --- | --- |
| `flowloom-core` | `libbpf`, `jsonfilter`, `usign` | Daemon, observer, WAN meter, BPF object, FLR archive, signed updater, interface discovery, settings and init services |
| `flowloom-policy` | `flowloom-core`, `nftables`, `ip-full`, `iputils-ping`, `jsonfilter`, `flock` | Controller, monitor, RPC policy locking dependency, example configuration and opt-in policy service |
| `luci-app-flowloom` | `flowloom-core`, `luci-base`, `rpcd`, `jsonfilter` | LuCI pages, rpcd backend and access controls |

The OpenWrt 24.10.5 feed pulls in `libelf` through `libbpf` and `zlib`
through `libelf`. The kernel must also support TCX and the required BPF
features. The [rpcd ACL](../ui/root/usr/share/rpcd/acl.d/luci-app-flowloom.json)
grants read access to status, the catalogue, rule metadata and WAN totals.
Both records methods, device and interface inventories, settings, policy
information and configuration actions require write permission.

## Build choices

Run these from the repository root. The top-level observer target performs
source checks. The last command builds the live Linux observer with libbpf
and a BPF-capable clang.

```sh
make core                      # build engine test binaries and daemon, check observer sources
make policy                    # optional controller
make all                       # both groups
make -C observer all bpf       # Linux loader and BPF object
```
