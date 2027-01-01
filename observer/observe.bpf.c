// SPDX-License-Identifier: GPL-2.0-only
// LAN boundary only. This program never redirects, marks or modifies an skb.
#include "abi.h"
#define SEC(s) __attribute__((section(s),used))
#define INLINE static __attribute__((always_inline)) inline
#define TCX_NEXT (-1)
#define MAP(t,k,v,n) struct { int (*type)[t]; k *key; v *value; int (*max_entries)[n]; }
/* A different name prevents mixing v1 loaders with the new 64-byte layout. */
MAP(1, struct fl_key, struct fl_meter, 1024) meters_v2 SEC(".maps");
MAP(2, fl_u32, struct fl_options, 1) settings SEC(".maps");
MAP(6, fl_u32, struct fl_health, 1) health SEC(".maps");
MAP(6, fl_u32, struct fl_fragment, 1) scratch SEC(".maps");
struct { int (*type)[27]; int (*max_entries)[65536]; } events SEC(".maps");

struct __sk_buff {
    fl_u32 len, pkt_type, mark, queue_mapping, protocol, vlan_present, vlan_tci, vlan_proto;
    fl_u32 priority, ingress_ifindex, ifindex, tc_index, cb[5], hash, tc_classid;
    fl_u32 data, data_end;
};
_Static_assert(__builtin_offsetof(struct __sk_buff,data)==76,"skb UAPI layout");
static void *(*const lookup)(const void *,const void *) = (void *)1;
static long (*const put)(const void *,const void *,const void *,fl_u64) = (void *)2;
static fl_u64 (*const ktime)(void) = (void *)5;
static fl_u32 (*const cpu)(void) = (void *)8;
static long (*const load)(struct __sk_buff *,fl_u32,void *,fl_u32) = (void *)26;
static long (*const lock)(struct bpf_spin_lock *) = (void *)93;
static long (*const unlock)(struct bpf_spin_lock *) = (void *)94;
static long (*const output)(void *,void *,fl_u64,fl_u64) = (void *)130;

INLINE fl_u16 be16(const fl_u8 *p) { return ((fl_u16)p[0] << 8) | p[1]; }
INLINE fl_u32 be32(const fl_u8 *p) { return ((fl_u32)be16(p) << 16) | be16(p+2); }
struct packet {
    struct fl_key k;
    fl_u32 seq, ack, start, size;
    fl_u8 flags;
};
enum { FIN = 1, SYN = 2, RST = 4, ACK = 16 };
INLINE int parse(struct __sk_buff *s, int down, struct packet *pkt)
{
    const fl_u8 *p = (const fl_u8 *)(unsigned long long)s->data;
    const fl_u8 *end = (const fl_u8 *)(unsigned long long)s->data_end;
    struct fl_key *k = &pkt->k;
    k->ifindex = s->ifindex;
    k->vlan = s->vlan_present ? (s->vlan_tci & 4095) : FL_UNTAGGED;
    if (p+14 > end) return 2;
    fl_u16 ether = be16(p+12);
    fl_u32 l2 = 14, transport, ip;
    p += 14;
    if (ether == 0x8100 || ether == 0x88a8) {
        if (k->vlan != FL_UNTAGGED) return 1;
        if (p+4 > end) return 2;
        k->vlan = be16(p) & 4095;
        ether = be16(p+2);
        p += 4;
        l2 = 18;
    }
    if (ether == 0x0800) {
        if (p+20 > end) return 2;
        ip = (p[0] & 15)*4;
        if ((p[0]>>4)!=4 || ip<20 || be16(p+2)<ip || be16(p+2)+l2 > s->len) return 2;
        if (be16(p+6)&0x3fff) return 3;
        k->family = 4;
        k->proto = p[9];
        __builtin_memcpy(k->client,p+(down?16:12),4);
        __builtin_memcpy(k->remote,p+(down?12:16),4);
        transport = be16(p+2)-ip;
        p += ip;
    } else if (ether == 0x86dd) {
        if (p+40 > end || (p[0]>>4)!=6) return 2;
        k->family = 6;
        k->proto = p[6];
        if (k->proto == 44) return 3;
        __builtin_memcpy(k->client,p+(down?24:8),16);
        __builtin_memcpy(k->remote,p+(down?8:24),16);
        transport = be16(p+4);
        ip = 40;
        if (transport+40+l2 > s->len) return 2;
        p += 40;
    } else return 1;
    if (k->proto == 6) {
        if (transport<20 || p+20>end) return 2;
        fl_u32 h = (p[12]>>4)*4;
        if (h<20 || h>transport) return 2;
        pkt->seq = be32(p+4);
        pkt->ack = be32(p+8);
        pkt->flags = p[13];
        pkt->start = l2+ip+h;
        pkt->size = transport-h;
    } else if (k->proto == 17) {
        if (transport<8 || p+8>end || be16(p+4)<8 || be16(p+4)>transport) return 2;
        pkt->start = l2 + ip + 8;
        pkt->size = be16(p+4) - 8;
    } else return 1;
    if (p+4 > end) return 2;
    k->sport = be16(p+(down?2:0));
    k->port = be16(p+(down?0:2));
    return k->sport && k->port ? 0 : 1;
}

/* A packet routed between two observed LANs crosses both TCX links. Count
 * it once on ingress. Only bind a reply to another LAN after its forwarding
 * egress was actually observed, never on a matching reverse tuple alone. */
INLINE int forwarded(struct __sk_buff *s, const struct fl_options *opt,
                     const struct fl_key *k)
{
    fl_u32 from = s->ingress_ifindex;
    if (from == k->ifindex || !fl_lan_slot(opt, from)) return 0;
    unsigned peer = fl_lan_slot(opt, k->ifindex);
    if (!peer) return 0;
    struct fl_key original;
    fl_reverse(&original, k, from);
    struct fl_meter *owner = lookup(&meters_v2, &original);
    if (owner) {
        lock(&owner->lock);
        fl_set_peer(owner, peer);
        unlock(&owner->lock);
    }
    return 1;
}

INLINE int reply_on(const struct fl_key *k, fl_u32 idx, unsigned peer, fl_u64 now)
{
    if (!idx || idx == k->ifindex) return 0;
    struct fl_key r;
    fl_reverse(&r, k, idx);
    struct fl_meter *m = lookup(&meters_v2, &r);
    return m && fl_peer(m) == peer && !(k->proto == 17 && now > m->last + 30*FL_SECOND_NS);
}

INLINE struct fl_meter *find_reply(struct fl_key *k, const struct fl_options *opt, fl_u64 now)
{
    unsigned peer = fl_lan_slot(opt, k->ifindex);
    if (!peer) return 0;
    fl_u32 idx;
    if (reply_on(k, opt->interfaces[0], peer, now)) idx = opt->interfaces[0];
    else if (reply_on(k, opt->interfaces[1], peer, now)) idx = opt->interfaces[1];
    else if (reply_on(k, opt->interfaces[2], peer, now)) idx = opt->interfaces[2];
    else if (reply_on(k, opt->interfaces[3], peer, now)) idx = opt->interfaces[3];
    else return 0;
    struct fl_key original;
    fl_reverse(&original, k, idx);
    struct fl_meter *m = lookup(&meters_v2, &original);
    if (!m || fl_peer(m) != peer) return 0;
    *k = original;
    return m;
}

INLINE int observe(struct __sk_buff *s, int down)
{
    fl_u32 zero = 0;
    struct fl_health *h = lookup(&health,&zero);
    if (!h) return TCX_NEXT;
    struct packet pkt = {};
    int rc = parse(s,down,&pkt);
    if (rc) {
        if (rc == 2) h->truncated++;
        else if (rc == 3) h->fragmented++;
        else h->unsupported++;
        return TCX_NEXT;
    }
    struct fl_options *opt = lookup(&settings,&zero);
    if (!opt) return TCX_NEXT;
    if (down && opt->interfaces[1] && forwarded(s, opt, &pkt.k)) return TCX_NEXT;
    fl_u64 now = ktime();
    int syn = !down && (pkt.flags & (SYN|ACK|FIN|RST)) == SYN;
    struct fl_meter *m = lookup(&meters_v2,&pkt.k);
    if (!down && !m && !syn && opt->interfaces[1]) {
        m = find_reply(&pkt.k, opt, now);
        if (m) down = 1;
    }
    fl_u32 len = s->len;
    h->packets++;
    if (down) h->down_bytes += len;
    else h->up_bytes += len;

    int dns = opt->observe && pkt.k.proto == 17 && pkt.k.port == 53;
    unsigned kind = FL_DNS_BAD;
    fl_u16 id = 0;
    if (dns) {
        fl_u8 head[6];
        if (pkt.size >= 12 && !load(s, pkt.start, head, sizeof(head))) {
            id = be16(head);
            kind = fl_dns_kind(down, be16(head+2), be16(head+4), pkt.size);
        }
    }
    if (!m) {
        // Only clients initiate an observation. A reply alone cannot create one.
        if (down) {
            if (dns) fl_dns_observe(&h->dns, 0, now, kind, id);
            return TCX_NEXT;
        }
        struct fl_meter empty = {};
        put(&meters_v2,&pkt.k,&empty,1); // BPF_NOEXIST
        m = lookup(&meters_v2,&pkt.k);
        if (!m) {
            if (dns) h->dns.filtered++;
            h->table_full++;
            return TCX_NEXT;
        }
    }
    fl_u32 core = cpu();
    fl_u64 sec = now / FL_SECOND_NS;
    if (sec != h->second) {
        h->second = sec;
        h->bytes = h->starts = 0;
    }
    fl_u32 take = 0, offset = 0, order = 0;
    fl_u64 cookie = 0, born = 0;
    /* Only new client generations need a signature read. Commit the result
     * under the lock. No UDP data leaves the kernel. */
    unsigned udp_kind = FL_STUN_NONE;
    if (!down && pkt.k.proto == 17 && opt->observe &&
        (pkt.k.port == FL_STUN_PORT || fl_disco_ports(&pkt.k)) &&
        (!m->cookie || now > m->last + 30*FL_SECOND_NS)) {
        if (pkt.k.port == FL_STUN_PORT && pkt.size >= FL_STUN_HEADER) {
            fl_u8 head[8];
            if (!load(s, pkt.start, head, sizeof(head)))
                udp_kind = fl_stun_request(be16(head), be16(head+2), be32(head+4), pkt.size);
            if (udp_kind == FL_STUN_BINDING && pkt.size == FL_TAILSCALE_STUN_SIZE) {
                fl_u8 attrs[16];
                if (!load(s, pkt.start + FL_STUN_HEADER, attrs, sizeof(attrs)) &&
                    fl_tailnode_attributes(attrs)) udp_kind = FL_STUN_TAILSCALE_BINDING;
            }
        } else if (pkt.size >= FL_DISCO_MIN_SIZE) {
            fl_u8 magic[6];
            if (!load(s, pkt.start, magic, sizeof(magic)) && fl_disco_magic(magic))
                udp_kind = FL_TAILSCALE_DISCO;
        }
    }
    // The lock covers both directions and all CPUs. No helpers inside it.
    lock(&m->lock);
    if (!down && (!m->cookie ||
        (syn && ((m->flags & (FL_MIDSTREAM|FL_CLOSED)) || m->client_seq!=pkt.seq+1)) ||
        (pkt.k.proto==17 && now>m->last+30*FL_SECOND_NS))) {
        if (m->cookie) {
            if (dns && fl_dns_expired(&m->dns, now)) h->dns.timeout++;
            h->replaced++;
        }
        if (h->serial < 0xffffffffffffull && core < 65536) {
            m->cookie = (++h->serial << 16) | core;
            m->born = now;
            m->flags = 0;
            m->issued = m->copied = 0;
            m->sample_end_ns = 0;
            m->up_bytes = m->down_bytes = 0;
            if (pkt.k.proto == 6) m->client_seq = pkt.seq + 1;
            else m->udp_kind = udp_kind;
            m->server_seq = 0;
            m->server_end = 0;
            h->started++;
            if (pkt.k.proto==6 && (!syn || pkt.size)) m->flags = FL_MIDSTREAM;
            else if (syn && opt->observe && (pkt.k.port==443 || pkt.k.port==853 ||
                                             (pkt.k.port==80 && opt->http))) {
                if (h->starts < opt->starts_per_cpu) {
                    h->starts++;
                    m->flags = FL_SAMPLE;
                } else { m->flags = FL_LIMIT; h->limited++; }
            }
        } else { m->flags = FL_LOST; h->lost++; }
    }
    if (dns) {
        if (!m->cookie || now < m->born || m->flags & FL_LOST) h->dns.filtered++;
        else fl_dns_observe(&h->dns, &m->dns, now, kind, id);
    }
    if (now > m->last) m->last = now;
    if (down) m->down_bytes += len;
    else m->up_bytes += len;
    if (fl_sample_open(m, now)) {
        if (down && (pkt.flags & (SYN|ACK|FIN|RST)) == (SYN|ACK))
            fl_syn_ack(m, now, pkt.ack, pkt.seq, pkt.size);
        if (down && (m->flags & FL_ACKED) && pkt.size &&
            (pkt.flags & (SYN|ACK|RST)) == ACK) {
            fl_u32 end = pkt.seq + pkt.size;
            if ((fl_u32)(end - m->server_seq) < 0x80000000u &&
                (fl_u32)(end - m->server_end) < 0x80000000u)
                m->server_end = end;
        }
        if (!down && pkt.size && !(m->flags & FL_NO_COPY) &&
            (fl_u32)(pkt.seq - m->client_seq) < FL_PREFIX) {
            offset = pkt.seq - m->client_seq;
            if (!opt->observe || (pkt.k.port==80 && !opt->http)) m->flags |= FL_NO_COPY;
            else if (!(m->flags & FL_ACKED) || (pkt.flags & (SYN|ACK|RST))!=ACK ||
                     !fl_sample_ack_matches(m, pkt.ack)) m->flags |= FL_NO_COPY;
            else {
                take = fl_reserve_prefix(m, h, offset, pkt.size, opt->bytes_per_cpu);
                if (take) fl_set_sample_end(m, now);
                order = fl_issued(m);
                cookie = m->cookie;
                born = m->born;
            }
        }
    }
    if (pkt.flags & (FIN|RST)) m->flags |= FL_CLOSED;
    unlock(&m->lock);
    // A missing ordinal invalidates this sample. Never back-pressure forwarding.
    if (take && take<=FL_PREFIX) {
        struct fl_fragment *ev = lookup(&scratch,&zero);
        // The outer check guarantees 1..FL_PREFIX. Encode that same range in
        // arithmetic because Linux 6.6 loses the nonzero bound across spills.
        _Static_assert((FL_PREFIX & (FL_PREFIX - 1)) == 0, "power-of-two prefix");
        fl_u64 bytes = take - 1;
        __asm__ volatile("" : "+r"(bytes));
        bytes = (bytes & (FL_PREFIX - 1)) + 1;
        if (!ev || load(s,pkt.start,ev->bytes,bytes)) { h->lost++; return TCX_NEXT; }
        ev->key = pkt.k;
        ev->abi = FL_OBS_ABI;
        ev->ordinal = order;
        ev->cookie = cookie;
        ev->born = born;
        ev->offset = offset;
        ev->length = bytes;
        if (output(&events,ev,FL_HEADER+bytes,0)) h->lost++;
        else h->copies += bytes;
    }
    return TCX_NEXT;
}
SEC("tcx/ingress") int lan_in(struct __sk_buff *s) { return observe(s,0); }
SEC("tcx/egress") int lan_out(struct __sk_buff *s) { return observe(s,1); }
char obs_license[] SEC("license") = "GPL";
