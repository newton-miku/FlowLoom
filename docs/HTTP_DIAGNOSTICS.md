# Short-lived HTTP diagnostics

FlowLoom can show the first validated plaintext HTTP/1.1 request of a new
TCP/80 connection. Use this to check whether an unclassified host serves
an API, a web page or a package download. A file extension is a hint about
a request target. It cannot establish the content type, response status or
application identity.

## Start and stop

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

## What the daemon keeps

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

## Why only the first request?

The [packetd HTTP/1.1 decoder](https://github.com/packetd/packetd/blob/aa14ed572c5094107b4e2d63755e89dc87cf3c42/protocol/phttp/decoder.go)
separates header parsing from optional, size-limited response body capture.
FlowLoom uses the first request header already sampled for classification.
Its Host, method and target shape help review a rule without tracking later
requests or buffering responses on a memory-constrained router. Bodies can
expose private content. Decrypting HTTPS would require access to plaintext
or session secrets beyond what the passive observer sees. The diagnostic
session keeps only the summary and leaves encrypted traffic untouched.

## Resource and access limits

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
