/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_OBSERVER_ABI_H
#define FLOWLOOM_OBSERVER_ABI_H
/* Private, native-endian ABI between the TCX links and their owner.
 * IP addresses are network-order bytes. No kernel types or CO-RE required. */
typedef unsigned char fl_u8;
typedef unsigned short fl_u16;
typedef unsigned int fl_u32;
typedef unsigned long long fl_u64;
#define FL_OBS_ABI 2u
#define FL_PREFIX 4096u
/* Permit one full retransmit inside the same prefix. Physical bytes still
 * consume the per-CPU copy allowance, and ordinals are independently capped. */
#define FL_COPY_LIMIT (2u * FL_PREFIX)
#define FL_FRAGMENTS 12u
#define FL_SECOND_NS 1000000000ull
/* The sampling horizon is independent of rate buckets and idle timers. */
#define FL_BASE_NS FL_SECOND_NS
#define FL_ASSEMBLY_NS (750ull * 1000000)
#define FL_MAX_SAMPLE_NS (3ull * FL_SECOND_NS)
/* A SYN candidate may need one bounded extra second for a delayed SYN-ACK.
 * This applies only before the first client fragment and never to midstream
 * or already established candidates. */
#define FL_SLOW_SAMPLE_NS (4ull * FL_SECOND_NS)
#define FL_GRACE_NS (100ull * 1000000)
#define FL_UNTAGGED 65535u
#define FL_INTERFACES 4u

struct fl_key {
    fl_u32 ifindex;
    fl_u16 vlan;
    fl_u8 family, proto;
    fl_u8 client[16], remote[16];
    fl_u16 sport, port;
};
#if !defined(__LINUX_BPF_H__) && !defined(_UAPI__LINUX_BPF_H__)
struct bpf_spin_lock { fl_u32 val; };
#endif
enum fl_flags {
    FL_SAMPLE = 1, FL_ACKED = 2, FL_CLOSED = 4, FL_LOST = 8,
    FL_LIMIT = 16, FL_MIDSTREAM = 32, FL_NO_COPY = 64, FL_EXHAUSTED = 128
};
/* UDP evidence is an exact enum on the wire. Keep it separate from the
 * meter.flags bitset, which controls TCP sampling and expiry. */
enum fl_udp_kind {
    FL_STUN_NONE = 0, FL_STUN_BINDING = 1, FL_TURN_CONTROL = 2,
    FL_STUN_TAILSCALE_BINDING = 3, FL_TAILSCALE_DISCO = 4
};
#define FL_STUN_PORT 3478u
#define FL_STUN_HEADER 20u
#define FL_TAILSCALE_STUN_SIZE 40u
#define FL_DISCO_PORT 41641u
#define FL_DISCO_MIN_SIZE (6u + 32u + 24u + 16u + 2u)
#define FL_DNS_WINDOW_MS 3000u
#define FL_DNS_NS (FL_DNS_WINDOW_MS * 1000000ull)
enum fl_dns_state { FL_DNS_IDLE, FL_DNS_PENDING, FL_DNS_BLOCKED, FL_DNS_DONE };
struct fl_dns_slot {
    fl_u64 since;
    fl_u16 id, state;
};
struct fl_meter {
    struct bpf_spin_lock lock;
    fl_u8 flags, issued;
    fl_u16 copied;
    fl_u64 cookie, born, last, up_bytes, down_bytes;
    /* UDP uses the otherwise idle TCP sequence space, never another IP map. */
    union {
        struct {
            fl_u32 client_seq, server_seq;
            fl_u32 sample_end_ns; /* relative to born */
            fl_u32 server_end;
        };
        struct fl_dns_slot dns;
        fl_u32 udp_kind;
    };
};
_Static_assert(FL_SLOW_SAMPLE_NS <= 0xffffffffu && FL_SLOW_SAMPLE_NS >= FL_MAX_SAMPLE_NS &&
               FL_MAX_SAMPLE_NS >= FL_BASE_NS,
               "sample horizon must fit the relative timestamp");
_Static_assert(FL_FRAGMENTS <= 15 && FL_INTERFACES <= 15 && FL_COPY_LIMIT <= 65535, "meter widths");

/* The low nibble counts issued fragments, the high nibble records the
 * one-based peer LAN slot. A C bitfield here makes Linux 6.6 reject the
 * containing BTF type for bpf_spin_lock. Keep the meter at 64 bytes. */
static inline __attribute__((always_inline)) unsigned fl_issued(const struct fl_meter *m)
{ return m->issued & 15u; }
static inline __attribute__((always_inline)) unsigned fl_peer(const struct fl_meter *m)
{ return m->issued >> 4; }
static inline __attribute__((always_inline)) void fl_set_peer(struct fl_meter *m, unsigned peer)
{ m->issued = (fl_u8)(fl_issued(m) | (peer << 4)); }

static inline __attribute__((always_inline)) int fl_may_sample(const struct fl_meter *m)
{
    return (m->flags & (FL_SAMPLE | FL_CLOSED | FL_LOST | FL_LIMIT |
                        FL_EXHAUSTED | FL_NO_COPY | FL_MIDSTREAM)) == FL_SAMPLE;
}

/* A silent candidate owns no daemon sample slot. Once the first fragment is
 * issued, neither retransmissions, FIN nor later ACKs may move the deadline. */
static inline __attribute__((always_inline)) fl_u64 fl_cutoff_ns(const struct fl_meter *m)
{
    if (fl_issued(m)) return m->sample_end_ns;
    /* UDP DNS state aliases sample_end_ns. Only read a provisional deadline
     * from a still-eligible TCP handshake with a verified SYN-ACK. */
    if (!fl_may_sample(m)) return FL_BASE_NS;
    if (!(m->flags & FL_ACKED)) return FL_SLOW_SAMPLE_NS;
    return m->sample_end_ns ? m->sample_end_ns : FL_MAX_SAMPLE_NS;
}

static inline __attribute__((always_inline)) int
fl_sample_open(const struct fl_meter *m, fl_u64 now)
{
    return fl_may_sample(m) && now >= m->born && now - m->born < fl_cutoff_ns(m);
}

/* Called only for a SYN-ACK in the open sampling window, under the meter
 * lock. Retransmissions cannot move the deadline. A late valid SYN-ACK has
 * at most one assembly interval left, bounded by the pre-ACK horizon. */
static inline __attribute__((always_inline)) void
fl_syn_ack(struct fl_meter *m, fl_u64 now, fl_u32 ack, fl_u32 seq, fl_u32 size)
{
    if (ack != m->client_seq || size ||
        ((m->flags & FL_ACKED) && m->server_seq != seq + 1)) {
        m->flags |= FL_LOST;
        return;
    }
    if (m->flags & FL_ACKED) return;
    fl_u64 age = now - m->born;
    if (age > FL_MAX_SAMPLE_NS - FL_ASSEMBLY_NS) {
        fl_u64 end = age + FL_ASSEMBLY_NS;
        m->sample_end_ns = (fl_u32)(end > FL_SLOW_SAMPLE_NS ? FL_SLOW_SAMPLE_NS : end);
    }
    m->server_seq = seq + 1;
    m->server_end = m->server_seq;
    m->flags |= FL_ACKED;
}

static inline __attribute__((always_inline)) void
fl_set_sample_end(struct fl_meter *m, fl_u64 now)
{
    if (fl_issued(m) != 1 || m->sample_end_ns) return;
    fl_u64 end = now - m->born + FL_ASSEMBLY_NS;
    if (end < FL_BASE_NS) end = FL_BASE_NS;
    if (end > FL_MAX_SAMPLE_NS) end = FL_MAX_SAMPLE_NS;
    m->sample_end_ns = (fl_u32)end;
}

static inline int fl_final_due(const struct fl_meter *m, fl_u64 now)
{
    return m->cookie && now >= m->born && now - m->born >= fl_cutoff_ns(m) + FL_GRACE_NS;
}

/* RFC 8489 section 5 and RFC 8656 sections 7, 8, 10, 12 and 17. Match the
 * entire message type to exclude indications, replies and reserved bits.
 * Test the space required by mandatory attributes without reading them. */
static inline __attribute__((always_inline)) unsigned
fl_stun_request(fl_u16 type, fl_u16 length, fl_u32 magic, fl_u32 payload)
{
    if (magic != 0x2112a442u || (length & 3u) || payload != FL_STUN_HEADER + length)
        return FL_STUN_NONE;
    if (type == 0x0001) return FL_STUN_BINDING;
    if ((type == 0x0003 && length >= 8) ||  /* Allocate: REQUESTED-TRANSPORT */
        type == 0x0004 ||                    /* Refresh: LIFETIME is optional */
        (type == 0x0008 && length >= 12) || /* CreatePermission: XOR-PEER-ADDRESS */
        (type == 0x0009 && length >= 20))   /* ChannelBind: also CHANNEL-NUMBER */
        return FL_TURN_CONTROL;
    return FL_STUN_NONE;
}

/* Called only after the Binding header check. Compare the SOFTWARE TLV
 * and the FINGERPRINT header in Tailscale's fixed-size request. Skip
 * transaction ID and CRC value entirely. This is a format signature. */
static inline __attribute__((always_inline)) int
fl_tailnode_attributes(const fl_u8 a[16])
{
    return a[0] == 0x80 && a[1] == 0x22 && a[2] == 0 && a[3] == 8 &&
           a[4] == 't' && a[5] == 'a' && a[6] == 'i' && a[7] == 'l' &&
           a[8] == 'n' && a[9] == 'o' && a[10] == 'd' && a[11] == 'e' &&
           a[12] == 0x80 && a[13] == 0x28 && a[14] == 0 && a[15] == 4;
}

/* DNS occupies the same union. STUN has a separate positive signature. */
static inline __attribute__((always_inline)) int
fl_disco_ports(const struct fl_key *k)
{
    return k->proto == 17 && k->port != 53 && k->port != FL_STUN_PORT &&
           (k->sport == FL_DISCO_PORT || k->port == FL_DISCO_PORT);
}

static inline __attribute__((always_inline)) int
fl_disco_magic(const fl_u8 p[6])
{
    return p[0] == 0x54 && p[1] == 0x53 && p[2] == 0xf0 &&
           p[3] == 0x9f && p[4] == 0x92 && p[5] == 0xac;
}

/* Restrict overloaded flags at both ends of the event socket. Never
 * interpret TCP flags, DNS state, fragments or error bits as signatures. */
static inline unsigned
fl_udp_evidence(const struct fl_key *k, unsigned issued, unsigned kind)
{
    if (k->proto != 17 || issued) return FL_STUN_NONE;
    if (k->port == FL_STUN_PORT && (kind == FL_STUN_BINDING ||
        kind == FL_TURN_CONTROL || kind == FL_STUN_TAILSCALE_BINDING)) return kind;
    if (kind == FL_TAILSCALE_DISCO && fl_disco_ports(k)) return kind;
    return FL_STUN_NONE;
}

/* Once one client fragment has been issued, later client ACKs may advance as
 * the server sends data.  The first sample still has to match the SYN-ACK
 * sequence captured in server_seq. */
static inline int fl_sample_ack_matches(const struct fl_meter *m, fl_u32 ack)
{
    if (!m) return 0;
    if (!fl_issued(m)) return ack == m->server_seq;
    fl_u32 span = m->server_end - m->server_seq;
    return span < 0x80000000u && (fl_u32)(ack - m->server_seq) <= span;
}

struct fl_fragment {
    struct fl_key key;
    fl_u16 abi, ordinal;
    fl_u64 cookie, born;
    fl_u32 offset, length;
    fl_u8 bytes[FL_PREFIX];
};
#define FL_HEADER 72u
struct fl_options {
    fl_u32 observe, http, starts_per_cpu, bytes_per_cpu;
    fl_u32 interfaces[FL_INTERFACES];
};
static inline __attribute__((always_inline)) unsigned
fl_lan_slot(const struct fl_options *opt, fl_u32 idx)
{
    if (!idx) return 0;
    if (opt->interfaces[0] == idx) return 1;
    if (opt->interfaces[1] == idx) return 2;
    if (opt->interfaces[2] == idx) return 3;
    if (opt->interfaces[3] == idx) return 4;
    return 0;
}
static inline __attribute__((always_inline)) void
fl_reverse(struct fl_key *r, const struct fl_key *k, fl_u32 idx)
{
    r->ifindex = idx;
    r->vlan = k->vlan;
    r->family = k->family;
    r->proto = k->proto;
    __builtin_memcpy(r->client, k->remote, 16);
    __builtin_memcpy(r->remote, k->client, 16);
    r->sport = k->port;
    r->port = k->sport;
}
struct fl_dns_counts {
    fl_u64 requests, responses, matched, timeout;
    fl_u64 ambiguous, filtered, malformed, unmatched;
};
struct fl_health {
    fl_u64 up_bytes, down_bytes, packets, started;
    fl_u64 unsupported, truncated, fragmented, table_full;
    fl_u64 lost, limited, replaced, copies;
    fl_u64 serial, second;
    fl_u32 starts, bytes;
    struct fl_dns_counts dns;
};
static inline __attribute__((always_inline)) int
fl_dns_expired(const struct fl_dns_slot *d, fl_u64 now)
{
    return d->state == FL_DNS_PENDING && now >= d->since && now - d->since >= FL_DNS_NS;
}

enum fl_dns_kind { FL_DNS_SKIP, FL_DNS_BAD, FL_DNS_QUERY, FL_DNS_REPLY };
/* Examine only ID, flags and QDCOUNT. One root label and type/class need
 * five bytes even for an empty question. Never copy a question or answer. */
static inline __attribute__((always_inline)) unsigned
fl_dns_kind(int down, fl_u16 flags, fl_u16 qd, fl_u32 payload)
{
    /* Only bit 6 remains reserved. DNSSEC can set AD and CD. */
    if (payload < 12 || (flags & 0x0040u)) return FL_DNS_BAD;
    if ((flags & 0x7a00u) || ((flags >> 15) != (unsigned)down) || qd != 1)
        return FL_DNS_SKIP;
    if (payload < 17 || (!down && (flags & 0x000fu))) return FL_DNS_BAD;
    return down ? FL_DNS_REPLY : FL_DNS_QUERY;
}

/* Executed under this generation's meter lock. Outstanding requests on
 * the same socket can overlap. Sacrifice matches rather than guessing.
 * Keep an ambiguous generation quiet until a full window has elapsed. */
static inline __attribute__((always_inline)) void
fl_dns_observe(struct fl_dns_counts *c, struct fl_dns_slot *d, fl_u64 now,
               unsigned kind, fl_u16 id)
{
    if (kind == FL_DNS_BAD) { c->malformed++; return; }
    if (kind == FL_DNS_SKIP) { c->filtered++; return; }
    if (d && d->state && now >= d->since && now - d->since >= FL_DNS_NS) {
        if (d->state == FL_DNS_PENDING) c->timeout++;
        d->state = FL_DNS_IDLE;
    }
    if (kind == FL_DNS_REPLY) {
        c->responses++;
        if (d && d->state == FL_DNS_PENDING && d->id == id && now >= d->since) {
            c->matched++;
            d->state = FL_DNS_DONE;
            d->since = now;
        } else c->unmatched++;
        return;
    }
    if (!d) { c->filtered++; return; }
    c->requests++;
    if (d->state == FL_DNS_PENDING || d->state == FL_DNS_BLOCKED ||
        (d->state == FL_DNS_DONE && d->id == id) || now < d->since) {
        c->ambiguous += d->state == FL_DNS_PENDING ? 2 : 1;
        d->state = FL_DNS_BLOCKED;
    } else d->state = FL_DNS_PENDING;
    d->id = id;
    if (now > d->since) d->since = now;
}

/* Called under the meter lock. The end of the last segment cannot tell us
 * which earlier bytes were seen or whether a retransmit agrees. Send every
 * in-prefix overlap for comparison, subject to both physical copy limits. */
static inline __attribute__((always_inline)) fl_u32
fl_reserve_prefix(struct fl_meter *m, struct fl_health *h,
                  fl_u32 offset, fl_u32 size, fl_u32 limit)
{
    if (offset >= FL_PREFIX || !size) return 0;
    if (size > FL_PREFIX - offset) size = FL_PREFIX - offset;
    if (fl_issued(m) >= FL_FRAGMENTS || m->copied + size > FL_COPY_LIMIT ||
        h->bytes > limit || size > limit - h->bytes) {
        m->flags |= FL_EXHAUSTED;
        h->limited++;
        return 0;
    }
    m->copied += size;
    h->bytes += size;
    ++m->issued;
    return size;
}
_Static_assert(sizeof(struct fl_key) == 44, "key layout");
_Static_assert(sizeof(struct fl_meter) == 64, "meter layout");
_Static_assert(__builtin_offsetof(struct fl_fragment, bytes) == FL_HEADER, "event layout");
_Static_assert(sizeof(struct fl_health) == 184, "health layout");
#endif
