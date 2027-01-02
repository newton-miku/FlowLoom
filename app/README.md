# FlowLoom app control plane

The `gaps` array in `status.json` subdivides two of the entries in `reasons`.
Each finalized flow with `no_endpoint_rule` contributes to one of `udp_443`,
`udp_53`, `udp_other`, `tcp_other`, `stun_binding` and `turn_control`.
Each flow with `no_evidence` contributes
to one of `midstream`, `seq_unverified`, `http_disabled`, `no_syn_ack`,
`no_client_data` and `no_host`. The categories describe what was visible at
the selected interface within the sample window. Do not add them again to
the unknown total or infer a protocol from a port number. The counters
remain available with detail storage disabled. Both arrays report `flows`
and decimal strings `up_bytes` and `down_bytes`. A final verdict contributes
one flow. Later cumulative meter events contribute the new bytes only.
The parent totals match `stats.unknown_up_bytes` and
`stats.unknown_down_bytes`, even when a detail row has been evicted.

## Classification and protocol hints

In `observe` mode the daemon checks eligible TCP 443 and 853 samples for
TLS SNI. HTTP Host inspection on TCP 80 requires `--http` on both processes.
HTTP prefixes may include private headers and content. A listed endpoint
can identify a service such as a public DNS provider by exact address,
transport and port. DNS health counters do not supply hostnames.
The optional [five-minute HTTP diagnostics](../docs/HTTP_DIAGNOSTICS.md)
can show up to 64 first-request summaries in memory.

For TCP/53, /443 and /853 a listed DNS endpoint can identify the
provider on a midstream flow with no sample. A FIN or RST preserves that
match. TCP/443 and /853 also allow a complete ClientHello with no SNI,
a final with no issued prefix or a verified sampling attempt where every
issued fragment is missing. The counters `fragments_absent`,
`fragments_mismatched` and `fragments_endpoint` expose missing, partial
and recovered attempts. Any observed hostname, ECH, conflicting or partial
sample, loss flag or unverified sequence prevents IP fallback. Exact
`endpoint` evidence cannot be learned. It identifies the service without
confirming a specific encrypted request.

Each `status.protocols` entry has an `id`, `label`, `confidence`, `flows`,
`up_bytes` and `down_bytes`. A flow contributes at most one protocol entry.
Its bytes may also appear in an application or an unknown reason. Keep
these totals separate when calculating recognition rates. The detail fields
`protocol` and `protocol_confidence` carry the ID and confidence, or two
empty strings for a flow without a hint.

| Confidence | Basis |
| --- | --- |
| `port_hint` | UDP destination 53, 443 or 41641, or TCP destination 853 |
| `address_port` | SSDP on UDP/1900 at a listed multicast address, or Syncthing discovery on UDP/21027 at the limited broadcast address or its designated IPv6 multicast address |
| `header` | A STUN Binding or TURN control request on UDP/3478, or a Tailscale Disco signature on an eligible UDP tuple |

Port and address hints cannot assign an application. A generic Binding or
TURN header alone also leaves the application unknown. Two first-datagram
signatures can independently match a listed Tailscale service. They produce
`stun_software` or `disco_magic` application evidence. Neither creates a
routing lease. These labels describe the observed outer flow and say
nothing about the applications inside it. See the
[header checks](../observer/README.md#stun-and-turn-request-headers).
`count` skips payload checks, application classification and protocol hints.
The ordinary flow tuples and byte counters remain available.

`flowloomd` receives one JSON object per AF_UNIX datagram over a mode-0600
socket. Offline replay uses one JSON object per line. Events use the public
ABI fields `abi`, `event`, connection tuple, `cookie`, `born`, and either a
bounded hexadecimal `fragment`, cumulative `meter` counters, `final` counters
or observer `health`. Only TCP sends fragments. For UDP with `issued=0`
the observer reports a bounded request kind in `flags`. The event carries
no UDP payload. The daemon atomically publishes `records.json`,
`catalog.json`, `learn.txt` and `status.json`. It has no network listener.

## In-memory connection details

Details start disabled. A positive lease lasts at most 604800 seconds.
The ring is shared by all clients, interfaces and services. A new final
verdict creates one row while the lease is active. Subsequent meters keep
its sequence and update bytes in place. The sequence, lease generation,
tuple, cookie and birth time must still match. Renewing a live lease keeps
existing rows. Stopping, expiry or critical memory pressure clears the
rows, invalidates their cursors and releases the allocation.

`--detail-rows` accepts `auto` or a power of two from 256 through 16384.
Omitting the argument retains the legacy 256-row size. Run
`flowloomd --l0-info` for the current recommendation, manual ceiling and
compiled row size. A 504-byte row costs about 126 KiB per 256 rows and
7.875 MiB at 16384 rows, excluding the rest of the daemon. The recommendation
starts at 256 and then uses conservative total/available RAM tiers of
192/48 MiB, 192/80 MiB, 384/128 MiB, 768/192 MiB, 768/384 MiB and
1.5 GiB/768 MiB for 512 through 16,384 rows. The manual ceiling is one
step higher, subject to the global limit. Below 32 MiB available
or with missing RAM data it stays at 256. Below 16 MiB available, the next
memory check releases browsing snapshots. Below 8 MiB available, collection
is declined or stopped at the next 30-second check. Allocation failure
also falls back by powers of two. Inspect `detail_capacity`, `detail_count`,
`detail_left`, `detail_epoch`, `detail_paging` and `detail_error` in status.
The error is empty on success, `reduced` on fallback and `memory` if denied.

`records.json` remains a newest-first window of up to 256 entries for
existing readers. Its `evicted` includes older rows still accessible through
paging. Pages report only actual ring evictions. Neither value represents
flow table eviction, which is reported by `stats.evicted`.

### Linux paging

The privileged rpcd adapter calls `flowloomd --records-page --state-dir DIR`.
The six newline-terminated stdin fields are cursor, limit, scope
(`all`, `known`, `unknown`), service IDs as CSV, client addresses as CSV,
and a space-separated search query. A seventh and eighth field can
optionally restrict `last` to a half-open interval of Unix seconds
`[since,until)` up to seven days long. Leave optional filters empty. The
client filter requires `IP@ifindex` for multiple LANs and plain IP for a
single LAN. The daemon checks the peer UID, lease and pending control files
over the private `records.sock` AF_UNIX sequenced-packet socket. At most
four clients may wait and one page is generated per event-loop iteration.

An empty cursor starts with the newest row. An `oldest` cursor starts an
ascending export. Both create a bounded immutable browse snapshot at the first
request and pin its sequence range.
Every successful response carries `epoch`, `capacity`, `total` (initial
unfiltered window size), `evicted`, `rows`, `gap` and `next`. A row's `seq`
is a decimal string. Continue with the opaque `next` value and unchanged
filters until it is empty. A page may contain no matches and still have a
cursor. One call scans at most 512 rows and returns at most 64 rows or
64 KiB. New arrivals and meter updates continue in L0 without changing an
existing browse snapshot. Up to three immutable snapshots can be active for
separate tabs or exports. Unchanged first-page requests share a snapshot.
The optional `resume` cursor returns to the first page of that same view.
Snapshots expire after five minutes of inactivity. When all slots are full,
the daemon prefers to reclaim first-page-only snapshots, then the least
recently used view. A reclaimed cursor returns `error=stale`. An expired
lease returns `error=expired`, malformed requests return `error=invalid`
and failed allocations return `error=unavailable`. Discard a partial export
on error.

With an empty cursor and no service, client or time filter, the response also
includes up to 168 descending nonempty entries in `hours`. These network-wide
totals are independent of scope and text filters. Each entry contains the
Unix hour start in seconds, known and unknown flow counts, then four decimal
strings for known upload, known download, unknown upload and unknown download
byte deltas. This anonymous series has no addresses or hostnames. It resets on stop, expiry,
restart, backward hour changes and jumps of at least 168 hours. Restoring
individual rows cannot reconstruct historical hourly totals.

On Linux, run `python3 -B app/tests/pages.py app/flowloomd` from the
repository root to exercise both traversal orders, stable snapshots, filtering and
expiry. The auto-sizing case fills the active ring with IPv6 connections,
253-character hostnames and 64-bit counters. It reports the daemon's
peak resident size and the largest page returned. For a separate stress
test that also fills the flow and sample tables, run
`python3 -B app/tests/memory.py --profile small --detail-rows auto`.
The memory harness defaults to 256 rows to preserve its baseline. It
reports actual usage and capacity independently of the 256-row
compatibility snapshot. Add `--observer` in a disposable test environment
with the privileges and [TCX prerequisites](../observer/README.md).

During an upgrade, a one-use administrator-provided `detail.restore`
snapshot can restore display rows for the remaining lease. Version 1
uses the existing fourteen-column TSV and lacks an interface ID. Multi-LAN
mode discards it in full. Successful restoration uses a new epoch, keeps
the original deadline, preserves only the newest rows that fit and never
injects old counters into the live flow table.

## Device identity mapping

Each entry in `status.json` under `devices` contains an anonymous `device-NNN`
label and counters. Linux live mode maps up to 128 client addresses in the
owner-only file `clients.tsv` (mode 0600) in the state directory. The first
line identifies the run and interface. Fields are separated by tabs.

    run	<device_epoch>	<interface>
    device-001	192.0.2.10
    device-002	2001:db8::10

The privileged management adapter must match the nonempty `device_epoch` in
`status.json` and the interface before joining the snapshots. The epoch combines
monotonic time in nanoseconds and the daemon PID. Labels are assigned in order
of first sighting and apply to one address for one run. A physical device can
have multiple addresses.

With several LANs, the header lists the comma-separated interfaces. Each
device row adds a third column containing its numeric ifindex. The matching
status device and connection detail include the same `ifindex`. Equal
addresses on different LANs therefore have distinct identities. The
single-interface layout is unchanged.

The daemon atomically replaces the mapping at startup and on the next snapshot
after new addresses appear. A write failure leaves traffic accounting running.
The next new address triggers another attempt. Clean shutdown removes the file
and clears the epoch. Offline replay leaves the epoch empty and skips the map.

## Hourly device and service history

A live detail lease also owns a sparse in-memory table keyed by hour,
client address (plus interface on multi-LAN installations) and service.
The first verdict increments the flow count. Subsequent cumulative meters
contribute only new bytes in the hour they arrive, including after the
L0 row is overwritten. The table retains up to 168 hours and 512 to 16,384
keys according to available RAM. A full table drops the oldest complete hour.
A full current hour still accepts updates to existing keys. A lost key,
untracked client or missing part of the requested interval makes the result
partial. The 128-address mapping applies across both address families.

Linux `--history --state-dir DIR` reads six LF-terminated fields from stdin
over the same owner-only control path as paging. Send period, since, until,
scope, service ID list and client list. Send zero for both bounds with
`today`, `24h` or `7d`. Today starts at the router's local midnight, which
must fall on a UTC hour boundary. Rolling periods include the current hour.
For `hours` supply a half-open interval of whole UTC hours up to seven days.
All filters intersect. A nonmatching address or ID returns an empty result.
The response includes byte and flow totals, hourly rows, the top 128 services
and top 15 client addresses, with separate truncation flags for the rankings.
`covered_from` and `covered_until` bound the collection window.
`detail_from` and `detail_until` describe the shorter L0 window.

`--visits` takes the same six fields plus an initially empty cursor. This
independent ring holds only verified same-flow HTTP Host or TLS SNI evidence,
including names with no matching rule. It holds at most one quarter as many
rows as the hourly table has keys. Long names can fill the shared string pool
earlier. Follow `next` with unchanged filters to retrieve up to 32 rows per
call. Concurrent overwrites set `gap` and leave surviving rows readable.
Neither history is persisted. Ending the lease, restarting the daemon or
moving the wall clock backwards clears them. Restored L0 rows never synthesize
hourly counters or visits.

Run `make -C app test-history-bounds` on Linux for simulated UTC+8 midnight,
clock changes and memory pressure. Run `python3 -B app/tests/history.py app/flowloomd`
for socket, expiry, intersection and pagination checks.
