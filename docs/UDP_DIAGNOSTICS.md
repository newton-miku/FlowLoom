# Single-client UDP diagnostics

Enable a trace only for a client you administer. A trace lasts 60 seconds.
For example, an administrator can start a UDP session for a test client,
inspect the newest page and stop the session early.

```sh
flowloomd --trace-diag start udp 192.0.2.20 0 --state-dir /var/run/flowloom
flowloomd --trace-diag read --state-dir /var/run/flowloom
flowloomd --trace-diag stop --state-dir /var/run/flowloom
```

Use one IPv4 or IPv6 source address. With UDP port zero the kernel admits
four destination ports. Each decoder requires a complete request.

| UDP destination | Protocol | Retained information |
| --- | --- | --- |
| 53 | DNS | One normalized query name, IN class and type, including A, AAAA and HTTPS |
| 123 | NTP | Version 3 or 4 and client mode |
| 1900 | SSDP | M-SEARCH and the generic target, with UUIDs and custom URNs hidden |
| 3478 | STUN or TURN | Binding, Allocate, Refresh, CreatePermission or ChannelBind request method |

A DNS query shows what the client asked its resolver. It does not prove a
connection to the answer, identify the app or change FlowLoom attribution.
Names and IP addresses can identify private services. Treat them as sensitive.
A STUN Binding request can explain an otherwise opaque UDP exchange without
disclosing transaction IDs, usernames, credentials, mapped peers or channel
numbers. STUN and TURN alone cannot identify the application.

An explicit port restricts the session to that destination. Use one of the
four standard ports above or a port from 1024 through 65535. Excluded ports
are 1194, 4433, 4500, 5349, 8443, 8853, 41641 and 51820. The standard ports
only invoke their designated decoder. A custom port also accepts any of
these structures and complete JSON objects or key-value forms. At least one
field and its value must satisfy the same allowlist as the HTTP trace.
Sensitive values and unsupported fields are hidden. A message containing
only credentials produces no row.

The decoder does not decrypt QUIC, DTLS or VPN traffic. It makes no guess
about the contents of unknown payloads. UDP/443 and UDP/853 are outside
the port range. Datagrams that fail structural checks are skipped even
on a permitted port. Port numbers and parse failures alone cannot establish
whether a packet is encrypted.

## Collection limits

The feature starts off. A UDP session needs Linux packet sockets, classic
socket filters and permission to open an AF_PACKET socket. If any selected
interface cannot be bound and filtered, startup releases all sockets and
returns an error. No promiscuous mode, per-flow observer changes, DNS proxy,
routing hooks or forwarding rules are added.

Each selected LAN receives a nonblocking cooked packet socket only for the
session. The kernel filter and userspace check client source, UDP destination,
IP and UDP lengths. They exclude outgoing traffic, IPv4 fragments and options,
IPv6 extension headers and payloads larger than 512 bytes. Hardware-offloaded
traffic and packets absent from the selected interface may be invisible.
Payloads briefly pass through a bounded kernel queue and a temporary decode
buffer. Records never contain raw datagrams. The buffer is wiped after each
receive, and closing the session discards all queued data and trace rows.

HTTP and UDP have independent rings of 32, 64 or 128 rows each, chosen using
available memory. A page shows up to 16 rows. Linux normally accounts for
twice the requested socket receive buffer size. The combined UDP queue
budget is about 32, 64 or 128 KiB across all selected LANs, in addition to
the rings and kernel socket overhead. The queue size limits bytes. The
number of packets it holds depends on kernel allocation and datagram size.

The sampler processes up to 16 datagrams in a batch and dequeues at most
128 per one-second window. Each of 64 hash buckets permits 64 decodes per
window. Flows sharing a bucket share its allowance. Waiting packets may
reach a later window. An overloaded queue can lose samples. A diagnostic
trace is unsuitable for measuring complete traffic volume.

| Read field | Meaning during this session |
| --- | --- |
| `udp_dequeued` | Datagrams removed from packet sockets, including skipped ones |
| `udp_rejected` | Dequeued datagrams that failed a header, structure or field check |
| `udp_limited` | Dequeued datagrams over the per-bucket allowance |
| `udp_dropped` | Kernel queue drops reported by the packet sockets |
| `udp_evicted` | Older decoded rows replaced in the UDP ring |

Packets outside the kernel filter and packets still waiting in a queue do
not increment the dequeued count. Subtract rejected and limited from
dequeued to obtain the number of decoded UDP rows since session start.
Subtract evicted to obtain the number of UDP rows currently retained.

## Reproduce the checks

Run `python3 -B app/tests/udp_trace.py` on Linux. The suite uses an AF_UNIX
socket pair to exercise the actual kernel filter with synthetic IPv4 and
IPv6 inputs, including malformed lengths, fragments and alternate clients.
When CAP_NET_RAW and packet sockets are available, a second test sends
synthetic messages solely to a loopback port bound by the test. It exercises
queue pressure, steady rates of 20 and 50 requests per second, redaction and
closing and reopening the sampler. Without that permission the loopback
test explicitly reports a skip while the decoder and filter checks still run.
