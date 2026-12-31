// SPDX-License-Identifier: GPL-2.0-only
// Build-only TCX proof. Ethernet on ONE LAN-side device, before WAN NAT.
// Pure metadata: no payload export, redirection, packet writes or marks.
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
#define SEC(s) __attribute__((section(s),used))
#define INLINE static __attribute__((always_inline)) inline
#define TCX_NEXT (-1)
#define LRU_SLOTS 4096
#define UNTAGGED 0xffff
struct key {
    u32 ifindex;
    u16 vlan;
    u8 version, proto;
    u8 client[16], remote[16];
    u16 local_port, remote_port;
};
struct counts { u64 up, down, up_bytes, down_bytes; };
_Static_assert(sizeof(struct key)==44, "key layout");
_Static_assert(sizeof(struct counts)==32, "counter layout");

// Stable UAPI offsets through data_end in linux/bpf.h. No vmlinux CO-RE.
struct __sk_buff {
    u32 len, pkt_type, mark, queue_mapping, protocol, vlan_present, vlan_tci, vlan_proto;
    u32 priority, ingress_ifindex, ifindex, tc_index, cb[5], hash, tc_classid;
    u32 data, data_end;
};
_Static_assert(__builtin_offsetof(struct __sk_buff,data)==76,"UAPI layout");
#define MAP(type_,key_,value_,n) struct { int (*type)[type_]; key_ *key; value_ *value; int (*max_entries)[n]; }
MAP(10,struct key,struct counts,LRU_SLOTS) flows SEC(".maps"); // LRU_PERCPU_HASH
MAP(6,u32,u64,4) health SEC(".maps"); // PERCPU_ARRAY
static void *(*const lookup)(const void *,const void *) = (void *)1;
static long (*const put)(const void *,const void *,const void *,u64) = (void *)2;

// 'reason' is one of the health counter indices: unsupported, truncated,
// fragmented, map update failure. Never consume the packet or stop other hooks.
INLINE int skip(u32 reason) {
    u64 *n = lookup(&health, &reason);
    if (n) (*n)++;
    return TCX_NEXT;
}

INLINE u16 be16(const u8 *p) { return ((u16)p[0] << 8) | p[1]; }
INLINE int observe(struct __sk_buff *s, int down) {
    const u8 *p = (const u8 *)(unsigned long long)s->data;
    const u8 *end = (const u8 *)(unsigned long long)s->data_end;
    struct key k = {0};
    k.ifindex = s->ifindex;
    k.vlan = s->vlan_present ? (s->vlan_tci & 4095) : UNTAGGED;
    if (p + 14 > end) return skip(1);
    u16 ether = be16(p+12);
    u32 l2len=14;
    p += 14;
    if (ether==0x8100 || ether==0x88a8) {
        if (k.vlan != UNTAGGED) return skip(0);
        if (p + 4 > end) return skip(1);
        k.vlan = be16(p) & 4095;
        ether = be16(p+2);
        p += 4;
        l2len=18;
    }
    u32 transport;
    if (ether==0x0800) {
        if (p+20>end) return skip(1);
        u32 ihl=(p[0]&15)*4;
        if ((p[0]>>4)!=4 || ihl<20 || be16(p+2)<ihl || be16(p+2)+l2len > s->len) return skip(1);
        if (be16(p+6)&0x3fff) return skip(2);
        k.version=4; k.proto=p[9];
        __builtin_memcpy(k.client,p+(down?16:12),4);
        __builtin_memcpy(k.remote,p+(down?12:16),4);
        transport=be16(p+2)-ihl;
        p+=ihl;
    } else if (ether==0x86dd) {
        if (p+40>end || (p[0]>>4)!=6) return skip(1);
        k.version=6; k.proto=p[6];
        if (k.proto==44) return skip(2);
        __builtin_memcpy(k.client,p+(down?24:8),16);
        __builtin_memcpy(k.remote,p+(down?8:24),16);
        transport=be16(p+4);
        if (transport+40+l2len > s->len) return skip(1);
        p+=40;
    } else return skip(0);
    // A transport header that is not in the linear part is deliberately skipped.
    if (k.proto==6) {
        if (transport<20 || p+20>end) return skip(1);
        u32 h=(p[12]>>4)*4;
        if (h<20 || h>transport) return skip(1);
    } else if (k.proto==17) {
        if (transport<8 || p+8>end || be16(p+4)<8 || be16(p+4)>transport) return skip(1);
    } else return skip(0);
    if (p+4>end) return skip(1);
    k.local_port = be16(p+(down?2:0));
    k.remote_port = be16(p+(down?0:2));
    struct counts *v = lookup(&flows,&k);
    if (!v) {
        const struct counts zero = {0};
        // BPF_NOEXIST preserves a concurrent insert. Re-read even on EEXIST.
        put(&flows,&k,&zero,1);
        v = lookup(&flows,&k);
        if (!v) return skip(3);
    }
    if (down) { v->down++; v->down_bytes += s->len; }
    else { v->up++; v->up_bytes += s->len; }
    return TCX_NEXT;
}
SEC("tcx/ingress") int lan_in(struct __sk_buff *s) { return observe(s,0); }
SEC("tcx/egress") int lan_out(struct __sk_buff *s) { return observe(s,1); }
char obs_license[] SEC("license") = "GPL";

