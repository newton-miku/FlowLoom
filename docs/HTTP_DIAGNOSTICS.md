# Short-lived plaintext diagnostics

The **采集与隐私** page offers two independent windows. **HTTP 诊断**
collects a minimal five-minute summary for all observed clients. **明文诊断**
collects a more detailed, filtered view of a single source address for
60 seconds. Both require write access. Opening the page starts neither
window. A status refresh reads no samples.

## Single-client trace

Select a device address or enter one IPv4 or IPv6 address. Select HTTP,
UDP or both, then choose **开启 60 秒**. HTTP requires the saved HTTP Host
setting. UDP works independently. Leaving the UDP port blank selects
53, 123, 1900 and 3478. See [UDP diagnostics](UDP_DIAGNOSTICS.md) for
port restrictions, supported structures, loss counters and socket costs.
The source filter spans the selected LANs. On overlapping networks the
same IP can identify more than one client.

Choose **查看样本** to load at most 16 recent entries. Expand one entry
to inspect its summary. Turning pages uses a sequence boundary. New writes
can evict unseen entries while the browser keeps previously read pages
until refresh, hide, expiry or loss of access. Choose **停止并清空** to end
the daemon session immediately. Closing or hiding the page clears the local
view and leaves the router timer running. A copy made with **复制本条摘要**
can remain in clipboard history beyond expiry.

The following commands demonstrate a client trace with HTTP and UDP.
Use an address you administer. The CLI accepts the three filter fields on
standard input to keep them out of the process argument list.

~~~sh
printf '%s\n' both 192.0.2.20 0 | flowloomd --trace-diag start --state-dir /var/run/flowloom
flowloomd --trace-diag read --state-dir /var/run/flowloom
flowloomd --trace-diag stop --state-dir /var/run/flowloom
~~~

LuCI uses the private methods <code>trace_diag(seconds, mode, client, port)</code>
and <code>trace_samples(epoch, before)</code>. Start with 60 seconds and stop
with 0. Read the first page with an empty epoch and zero cursor. For older
entries, use the exact epoch and positive next value from the previous
reply. The public status contains availability, lifetime, epoch, count and
capacity only.

For HTTP, only the first validated request of a new TCP/80 connection
qualifies. The daemon projects recognized path components, selected
header values and permitted form or JSON fields from the sampled prefix.
Only complete, unencoded HTTP bodies with a supported type and a declared
length of at most 512 bytes qualify for field parsing. Sensitive or unknown
values are hidden or omitted. The display text is bounded to 599 bytes.
It remains sensitive because hosts, addresses and some field values are
visible. No raw body, response or encrypted session is retained or replayed.

Each selected protocol gets a separate ring. With at least 64 MiB available
each holds 128 rows. At 24 to 64 MiB each holds 64, and below 24 MiB each
holds 32. Critical pressure blocks or ends a session. Session metadata and
both rings together are bounded at 272 KiB before socket queues, allocator
overhead and request processing. No trace ring or UDP socket is reserved
when this feature is off.

## Five-minute HTTP summary

FlowLoom can show the first validated plaintext HTTP/1.1 request of a new
TCP/80 connection. Use this to check whether an unclassified host serves
an API, a web page or a package download. A file extension is a hint about
a request target. It cannot establish the content type, response status or
application identity.

### Start and stop

The Linux daemon must be online in observe mode with a loaded rule image
and HTTP observation enabled on both the daemon and observer. Starting a
diagnostic session leaves observation settings, normal detail retention,
classification and routing unchanged.

```sh
flowloomd --http-diag start --state-dir /var/run/flowloom
flowloomd --http-diag read  --state-dir /var/run/flowloom
flowloomd --http-diag stop  --state-dir /var/run/flowloom
```

One session lasts five minutes for all clients on the observed interfaces.
A second start returns `active` and leaves the deadline untouched. Stop is
idempotent. To end collection early, stop the session explicitly. Closing
a browser tab does not stop the daemon's timer. FlowLoom also clears the
session on observer heartbeat loss, observer PID change or daemon shutdown.
An expired or stopped session returns `expired` on read. The next start
creates a fresh session. Connections born before its start are excluded,
including handshakes already being assembled.

### What the daemon keeps

The last 64 matching requests share one memory ring. Reads return the newest
first. Each row contains the Unix time of the verdict, client and destination
IP addresses, both ports, normalized Host, HTTP method, path depth, a known
file extension and any identified service ID and name. With several observed
interfaces the row also includes the interface index. An unclassified host
has ID zero and an empty service name.

The method must be one of `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`,
`OPTIONS` and `TRACE`. Depth counts nonempty path segments and caps at 32.
Only the last segment can supply an extension. A leading dot alone, a
trailing slash or an unfamiliar extension gives an empty string. Extensions
are normalized to lowercase and chosen from this list.

```text
html htm js css json xml png jpg jpeg webp gif svg ico woff woff2
pdf zip gz xz zst tar deb rpm apk ipk exe msi mp4 ts m3u8
```

For example, a request for `/packages/x86/tool.IPK?mirror=1` contributes
depth 3 and extension `ipk`. The diagnostic ring never receives the path,
query, fragment, cookies, credentials, body or raw request bytes. Host names
and IP addresses remain sensitive. Restrict access to trusted administrators
and review any data copied out of a session before sharing it.

Only completed, valid first request headers with one Host are eligible.
Encrypted HTTPS and HTTP/3 traffic, HTTP responses, requests on reused
connections after the first one, and incomplete or conflicting samples
produce no diagnostic rows. FlowLoom does not terminate TLS or intercept DNS.

### Why only the first request?

The [packetd HTTP/1.1 decoder](https://github.com/packetd/packetd/blob/aa14ed572c5094107b4e2d63755e89dc87cf3c42/protocol/phttp/decoder.go)
separates header parsing from optional, size-limited response body capture.
FlowLoom uses the first request header already sampled for classification.
Its Host, method and target shape help review a rule without tracking later
requests or buffering responses on a memory-constrained router. Bodies can
expose private content. Decrypting HTTPS would require access to plaintext
or session secrets beyond what the passive observer sees. The diagnostic
session keeps only the summary and leaves encrypted traffic untouched.

### Resource and access limits

The feature starts off. Disabled operation allocates no diagnostic ring and
adds no per-flow storage or clock reads. A session allocates one ring capped
at 32 KiB at compile time. Starting is rejected under critical memory pressure.
Reads use the existing temporary page buffer with a 64 KiB response limit.
No extra packet samples or observer hooks are requested. The normal HTTP
observer still handles a bounded prefix that may contain sensitive bytes.
The diagnostic parser examines it in place before the sample slot is cleared.

Rows never enter the status file, normal L0/L1/L2 stores, restore files or
routing hints through this feature. Independent connection detail recording
can still retain the same addresses and Host under its own settings. Stopping
either feature leaves the other's lifetime unchanged. The status object
`http_diag` reports availability, seconds left, session epoch, row count and
capacity. A disabled session has an empty epoch and zero seconds and rows.

Control and reads use the existing owner-only Linux `records.sock` channel
with same-UID peer checks in both directions. The ordinary text paging client
rejects binary control commands. The diagnostic CLI returns JSON for accepted
commands and application errors. Connection and transport failures return
a nonzero exit status.

## Test

Run `make -C app test` on Linux. The dedicated `app/tests/http_diag.py`
suite uses synthetic AF_UNIX events and needs no traffic from a real network.
