/* SPDX-License-Identifier: GPL-2.0-only */
/* A session owns its packet sockets. Never attach a second observer or
 * retain payloads. The same bounds apply before and after the socket queue. */
#ifndef FLOWLOOM_UDP_TRACE_H
#define FLOWLOOM_UDP_TRACE_H
#include <errno.h>
#include <stddef.h>
#include <strings.h>
#include <sys/socket.h>
#include <unistd.h>
#ifdef __linux__
#include <arpa/inet.h>
#include <linux/filter.h>
#include <linux/if_packet.h>
#include <linux/if_ether.h>
#include <net/if.h>
#endif

#define UDP_TRACE_BYTES 512u
#define UDP_TRACE_QUEUE_UNIT 512u
#define UDP_TRACE_RATE 128u
#define UDP_TRACE_SLOTS 64u
#define UDP_TRACE_PER_FLOW 64u

struct udp_trace {
    struct fl_key filter;
    unsigned count, cursor, received;
    struct { int fd; unsigned index; } lan[FL_INTERFACES];
    u64 since, dequeued, limited, rejected, dropped;
    unsigned slots[UDP_TRACE_SLOTS];
};
_Static_assert(sizeof(struct udp_trace) <= 1024, "bounded UDP sampler state");

static int udp_trace_port(unsigned port)
{
    switch (port) {
    case 0: case 53: case 123: return 1;
    case 1194: case 4433: case 4500: case 5349: case 8443: case 8853:
    case 41641: case 51820: return 0;
    default: return port >= 1024 && port <= 65535;
    }
}

#ifdef __linux__
static unsigned udp_u16(const unsigned char *p) { return (unsigned)p[0] << 8 | p[1]; }
static unsigned udp_u32(const unsigned char *p) { return udp_u16(p) << 16 | udp_u16(p+2); }

static int udp_client(const struct fl_key *f)
{
    static const unsigned char zero[16];
    return f && udp_trace_port(f->port) &&
        ((f->family == 4 && f->client[0] && f->client[0] < 224) ||
         (f->family == 6 && f->client[0] != 0xff && memcmp(f->client, zero, 16)));
}

/* One ordinary IN question. Copy only a complete, normalized DNS name.
 * Permit one EDNS0 OPT record and validate its options without retaining any. */
static int udp_dns(struct trace_row *r, const unsigned char *p, size_t n)
{
    if (n < 17 || (udp_u16(p+2) & ~0x0130u) || udp_u16(p+4) != 1 ||
        udp_u32(p+6) || udp_u16(p+10) > 1) return 0;
    size_t i = 12, used = 0;
    while (i < n && p[i]) {
        unsigned len = p[i++];
        if (len > 63 || len > n-i || used + (used != 0) + len > 253 ||
            p[i] == '-' || p[i+len-1] == '-') return 0;
        if (used) ++used;
        for (unsigned j = 0; j < len; ++j) {
            unsigned char c = p[i++];
            if (!(c >= 'a' && c <= 'z') && !(c >= 'A' && c <= 'Z') &&
                !(c >= '0' && c <= '9') && c != '-' && c != '_') return 0;
        }
        used += len;
    }
    if (!used || n-i < 5 || udp_u16(p+i+3) != 1) return 0;
    unsigned type = udp_u16(p+i+1);
    if (!type || (type >= 249u && type <= 254u)) return 0;
    size_t end = i + 5;
    if (p[11]) {
        if (n-end < 11 || p[end] || udp_u16(p+end+1) != 41 ||
            (udp_u32(p+end+5) & ~0x8000u) || udp_u16(p+end+9) != n-end-11) return 0;
        end += 11;
        while (end < n) {
            if (n-end < 4 || udp_u16(p+end+2) > n-end-4) return 0;
            end += 4 + udp_u16(p+end+2);
        }
    }
    if (end != n) return 0;
    used = 0;
    for (size_t j = 12; j < i;) {
        unsigned len = p[j++];
        if (used) r->host[used++] = '.';
        while (len--) {
            unsigned char c = p[j++];
            r->host[used++] = (char)(c >= 'A' && c <= 'Z' ? c + 32 : c);
        }
    }
    r->host[used] = 0;
    const char *name = type == 1 ? "A" : type == 28 ? "AAAA" : type == 65 ? "HTTPS" :
                       type == 12 ? "PTR" : type == 16 ? "TXT" : type == 33 ? "SRV" :
                       type == 5 ? "CNAME" : type == 15 ? "MX" : NULL;
    strcpy(r->protocol, "DNS");
    if (name) snprintf(r->summary, sizeof(r->summary), "Query %s", name);
    else snprintf(r->summary, sizeof(r->summary), "Query TYPE%u", type);
    snprintf(r->detail, sizeof(r->detail), "QNAME=%s\nQTYPE=%u\nQCLASS=IN", r->host, type);
    r->redacted = 1;
    return 1;
}

static int udp_stun(struct trace_row *r, const unsigned char *p, size_t n)
{
    if (n < FL_STUN_HEADER) return 0;
    unsigned method = udp_u16(p);
    if (!fl_stun_request(method, udp_u16(p+2), udp_u32(p+4), (unsigned)n)) return 0;
    int transport = 0, peer = 0, channel = 0;
    for (size_t i = FL_STUN_HEADER; i < n;) {
        if (n-i < 4) return 0;
        unsigned type = udp_u16(p+i), len = udp_u16(p+i+2);
        size_t padded = (len+3u) & ~3u;
        i += 4;
        if (padded > n-i) return 0;
        if (type == 0x0019) {
            if (len != 4 || (p[i] != 17 && p[i] != 6)) return 0;
            transport = 1;
        } else if (type == 0x0012) {
            if (!((len == 8 && p[i+1] == 1) || (len == 20 && p[i+1] == 2))) return 0;
            peer = 1;
        } else if (type == 0x000c) {
            if (len != 4 || (p[i] & 0xc0u) != 0x40u) return 0;
            channel = 1;
        }
        i += padded;
    }
    if ((method == 3 && !transport) || (method == 8 && !peer) ||
        (method == 9 && (!peer || !channel))) return 0;
    const char *name = method == 1 ? "Binding" : method == 3 ? "Allocate" :
                       method == 4 ? "Refresh" : method == 8 ? "CreatePermission" : "ChannelBind";
    strcpy(r->protocol, method == 1 ? "STUN" : "TURN");
    snprintf(r->summary, sizeof(r->summary), "%s request", name);
    snprintf(r->detail, sizeof(r->detail), "class=request\nmethod=%s", name);
    r->redacted = 1;
    return 1;
}

/* Restrict to classic mode-3, 48-byte clients. No extensions, timestamps
 * or reference IDs are emitted. Avoid guessing from a version byte alone. */
static int udp_ntp(struct trace_row *r, const unsigned char *p, size_t n)
{
    static const unsigned char zero[36];
    if (n != 48 || (p[0] != 0x1b && p[0] != 0x23 && p[0] != 0xdb && p[0] != 0xe3) ||
        p[1] || memcmp(p+4, zero, 36)) return 0;
    unsigned version = (p[0] >> 3) & 7;
    strcpy(r->protocol, "NTP");
    snprintf(r->summary, sizeof(r->summary), "NTPv%u client", version);
    snprintf(r->detail, sizeof(r->detail), "version=%u\nmode=3", version);
    r->redacted = 1;
    return 1;
}

static int udp_text(const unsigned char *p, size_t n, const char *v)
{
    return n == strlen(v) && !strncasecmp((const char *)p, v, n);
}

/* Do not expose user agent strings, UUIDs, arbitrary URNs or LOCATION. */
static int udp_ssdp(struct trace_row *r, const unsigned char *p, size_t n)
{
    static const char first[] = "M-SEARCH * HTTP/1.1\r\n";
    if (n < sizeof(first)+1 || memcmp(p, first, sizeof(first)-1)) return 0;
    const char *target = NULL;
    int host = 0, man = 0, mx = 0;
    size_t i = sizeof(first)-1;
    while (i < n) {
        size_t start = i;
        while (i < n && p[i] >= 32 && p[i] <= 126) ++i;
        if (n-i < 2 || p[i] != '\r' || p[i+1] != '\n') return 0;
        size_t len = i-start;
        i += 2;
        if (!len) {
            if (i != n || !man || !host || !target || !mx) return 0;
            strcpy(r->protocol, "SSDP");
            strcpy(r->summary, "M-SEARCH");
            snprintf(r->detail, sizeof(r->detail), "method=M-SEARCH\nST=%s", target);
            r->redacted = 1;
            return 1;
        }
        const unsigned char *line = p+start, *v = memchr(line, ':', len);
        if (!v || v == line) return 0;
        size_t k = (size_t)(v - line);
        for (size_t j = 0; j < k; ++j)
            if (!(line[j] >= 'a' && line[j] <= 'z') &&
                !(line[j] >= 'A' && line[j] <= 'Z') &&
                !(line[j] >= '0' && line[j] <= '9') && line[j] != '-') return 0;
        ++v;
        len -= k+1;
        while (len && *v == ' ') { ++v; --len; }
        while (len && v[len-1] == ' ') --len;
        if (udp_text(line, k, "MAN")) {
            if (man || !udp_text(v, len, "\"ssdp:discover\"")) return 0;
            man = 1;
        } else if (udp_text(line, k, "ST")) {
            if (target || !len) return 0;
            if (udp_text(v, len, "ssdp:all")) target = "ssdp:all";
            else if (udp_text(v, len, "upnp:rootdevice")) target = "upnp:rootdevice";
            else if (len > 5 && (udp_text(v, 5, "uuid:") || udp_text(v, 4, "urn:")))
                target = TRACE_HIDDEN;
            else return 0;
        } else if (udp_text(line, k, "HOST")) {
            if (host || !len) return 0;
            host = 1;
        } else if (udp_text(line, k, "MX")) {
            if (mx || len != 1 || v[0] < '1' || v[0] > '5') return 0;
            mx = 1;
        }
    }
    return 0;
}

static int udp_common(unsigned port)
{
    return port == 53 || port == 123 || port == 1900 || port == 3478;
}

static int udp_decode(struct trace_row *r, const unsigned char *p, size_t n, unsigned port)
{
    if (!n || n > UDP_TRACE_BYTES) return 0;
    switch (port) {
    case 53: return udp_dns(r, p, n);
    case 123: return udp_ntp(r, p, n);
    case 1900: return udp_ssdp(r, p, n);
    case 3478: return udp_stun(r, p, n);
    }
    if (!port || !udp_trace_port(port)) return 0;
    if (udp_stun(r, p, n) || udp_dns(r, p, n) || udp_ntp(r, p, n) ||
        udp_ssdp(r, p, n)) return 1;
    const unsigned char *first = p;
    trace_ws(&first, p+n);
    int json = first != p+n && *first == '{';
    if (!json && !((*p >= 'A' && *p <= 'Z') || (*p >= 'a' && *p <= 'z'))) return 0;
    if (!trace_fields_known(r, p, n, json)) return 0;
    strcpy(r->protocol, json ? "UDP JSON" : "UDP KV");
    strcpy(r->summary, json ? "JSON object" : "Key-value fields");
    return 1;
}

/* Receive cooked ingress packets only. Reject IPv4 options, fragments, IPv6
 * extension headers, length mismatches and large datagrams in the kernel.
 * An IPv4 source has a single word, IPv6 has four. */
static int udp_attach(int fd, const struct fl_key *f)
{
    unsigned v6 = f->family == 6, ip = v6 ? 40 : 20, src = v6 ? 8 : 12;
#define U_LOAD(size, offset) BPF_STMT(BPF_LD | BPF_##size | BPF_ABS, (offset))
#define U_DROP BPF_STMT(BPF_RET | BPF_K, 0)
#define U_EQ(value) BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, (value), 1, 0), U_DROP
#define U_LEN BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_X, 0, 1, 0), U_DROP
#define U_WORD(offset) U_LOAD(W, src + (offset)), U_EQ(udp_u32(f->client + (offset)))
    struct sock_filter code[] = {
        U_LOAD(B, SKF_AD_OFF + SKF_AD_PKTTYPE),
        BPF_JUMP(BPF_JMP | BPF_JGT | BPF_K, PACKET_MULTICAST, 0, 1), U_DROP,
        U_LOAD(B, 0), BPF_STMT(BPF_ALU | BPF_AND | BPF_K, v6 ? 0xf0u : 0xffu), U_EQ(v6 ? 0x60u : 0x45u),
        U_LOAD(B, v6 ? 6 : 9), U_EQ(17),
        U_LOAD(H, 6), BPF_JUMP(BPF_JMP | BPF_JSET | BPF_K, v6 ? 0u : 0xbfffu, 0, 1), U_DROP,
        U_WORD(0), BPF_STMT(BPF_JMP | BPF_JA, v6 ? 0u : 9u), /* three 3-instruction U_WORD checks */
        U_WORD(4), U_WORD(8), U_WORD(12),
        BPF_STMT(BPF_LD | BPF_W | BPF_LEN, 0),
        BPF_JUMP(BPF_JMP | BPF_JGT | BPF_K, ip + 8 + UDP_TRACE_BYTES, 0, 1), U_DROP,
        BPF_JUMP(BPF_JMP | BPF_JGT | BPF_K, ip + 8, 1, 0), U_DROP,
        BPF_STMT(BPF_MISC | BPF_TAX, 0),
        U_LOAD(H, v6 ? 4 : 2), BPF_STMT(BPF_ALU | BPF_ADD | BPF_K, v6 ? 40u : 0u), U_LEN,
        U_LOAD(H, ip+4), BPF_STMT(BPF_ALU | BPF_ADD | BPF_K, ip), U_LEN,
        U_LOAD(H, ip+2),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, f->port ? f->port : 53u, 4, 0),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, f->port ? f->port : 123u, 3, 0),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, f->port ? f->port : 1900u, 2, 0),
        BPF_JUMP(BPF_JMP | BPF_JEQ | BPF_K, f->port ? f->port : 3478u, 1, 0),
        U_DROP, BPF_STMT(BPF_RET | BPF_K, ip + 8 + UDP_TRACE_BYTES)
    };
#undef U_WORD
#undef U_LEN
#undef U_EQ
#undef U_DROP
#undef U_LOAD
    struct sock_fprog program = { .len = sizeof(code)/sizeof(code[0]), .filter = code };
    return !setsockopt(fd, SOL_SOCKET, SO_ATTACH_FILTER, &program, sizeof(program));
}

static int udp_unpack(struct fl_key *k, const struct fl_key *f, unsigned index,
                      const unsigned char *p, size_t n)
{
    unsigned v6 = f->family == 6, ip = v6 ? 40 : 20;
    if (!index || n <= ip+8 || n > ip+8+UDP_TRACE_BYTES ||
        udp_u16(p+ip+4) != n-ip || !udp_u16(p+ip)) return 0;
    if (v6) {
        if (p[0] >> 4 != 6 || p[6] != 17 || udp_u16(p+4) != n-40 ||
            memcmp(p+8, f->client, 16)) return 0;
    } else if (p[0] != 0x45 || p[9] != 17 || (udp_u16(p+6) & 0xbfff) ||
               udp_u16(p+2) != n || memcmp(p+12, f->client, 4)) return 0;
    unsigned port = udp_u16(p+ip+2);
    if (f->port ? port != f->port : !udp_common(port)) return 0;
    *k = (struct fl_key){.family = f->family, .proto = 17, .ifindex = index,
                         .vlan = FL_UNTAGGED, .sport = udp_u16(p+ip), .port = port};
    memcpy(k->client, f->client, v6 ? 16 : 4);
    memcpy(k->remote, p + (v6 ? 24 : 16), v6 ? 16 : 4);
    return 1;
}

/* Fixed, direct-mapped budgets. A hash collision shares the same allowance
 * rather than resetting it. The global read cap also counts rejected data. */
static int udp_budget(struct udp_trace *u, u64 now)
{
    if (now < u->since || now-u->since >= FL_SECOND_NS) {
        u->since = now;
        u->received = 0;
        memset(u->slots, 0, sizeof(u->slots));
    }
    return u->received < UDP_TRACE_RATE;
}

static int udp_allow(struct udp_trace *u, const struct fl_key *k)
{
    unsigned h = k->ifindex ^ k->port ^ k->sport;
    for (unsigned i = 0; i < 16; ++i) h = h * 33u + k->remote[i];
    unsigned slot = h % UDP_TRACE_SLOTS;
    return u->slots[slot]++ < UDP_TRACE_PER_FLOW;
}
#endif

static inline int udp_trace_polling(struct udp_trace *u, u64 ns)
{
#ifdef __linux__
    return u->count && udp_budget(u, ns);
#else
    (void)u; (void)ns;
    return 0;
#endif
}

/* PACKET_STATISTICS resets kernel counters on every read. Accumulate only
 * queue loss. Packets rejected by cBPF never enter this accounting. */
static inline void udp_trace_stats(struct udp_trace *u)
{
#ifdef __linux__
    for (unsigned i = 0; i < u->count; ++i) {
        struct tpacket_stats stats = {0};
        socklen_t len = sizeof(stats);
        if (!getsockopt(u->lan[i].fd, SOL_PACKET, PACKET_STATISTICS, &stats, &len) &&
            len >= sizeof(stats)) u->dropped += stats.tp_drops;
    }
#else
    (void)u;
#endif
}

static void udp_trace_close(struct udp_trace *u)
{
    for (unsigned i = 0; i < u->count; ++i) close(u->lan[i].fd);
    wipe(u, sizeof(*u));
}

/* Protocol zero leaves a fresh socket inactive until the filter, descriptor
 * flags and receive budget are ready. Bind each socket to one chosen LAN. */
static int udp_trace_open(struct udp_trace *u, const char *ifaces, const struct fl_key *filter,
                          unsigned capacity)
{
#ifdef __linux__
    struct fl_interfaces list;
    if ((capacity != 32 && capacity != 64 && capacity != 128) || u->count ||
        !udp_client(filter) || !ifaces || !fl_interfaces_parse(&list, ifaces)) return 0;
    u->filter = *filter;
    for (unsigned i = 0; i < list.count; ++i) {
        unsigned index = if_nametoindex(list.names[i]);
        if (!index) goto fail;
        int fd = socket(AF_PACKET, SOCK_DGRAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
        if (fd < 0) goto fail;
        u->lan[i].fd = fd;
        u->lan[i].index = index;
        ++u->count;
        /* Linux normally doubles SO_RCVBUF. Share one session budget
         * between all LANs, independent of the number of clients. */
        int cap = (int)(capacity * UDP_TRACE_QUEUE_UNIT / list.count);
        struct sockaddr_ll addr = { .sll_family = AF_PACKET, .sll_ifindex = (int)index,
            .sll_protocol = htons(filter->family == 6 ? ETH_P_IPV6 : ETH_P_IP) };
        if (setsockopt(fd, SOL_SOCKET, SO_RCVBUF, &cap, sizeof(cap)) ||
            !udp_attach(fd, filter) || bind(fd, (struct sockaddr *)&addr, sizeof(addr))) goto fail;
    }
    u->since = monotonic_ns();
    return 1;
fail:
    udp_trace_close(u);
#else
    (void)u; (void)ifaces; (void)filter; (void)capacity; (void)udp_trace_port(0);
#endif
    return 0;
}

/* 1 summary, 2 consumed but rejected, 0 idle/budget exhausted, -1 fatal. */
static int udp_trace_next(struct udp_trace *u, struct trace_row *row)
{
#ifdef __linux__
    if (!udp_trace_polling(u, monotonic_ns())) return 0;
    unsigned char packet[40+8+UDP_TRACE_BYTES];
    unsigned v6 = u->filter.family == 6, header = v6 ? 48 : 28;
    for (unsigned i = 0; i < u->count; ++i) {
        unsigned slot = u->cursor++ % u->count;
        struct sockaddr_ll addr = {0};
        socklen_t len = sizeof(addr);
        ssize_t n = recvfrom(u->lan[slot].fd, packet, sizeof(packet), MSG_TRUNC | MSG_DONTWAIT,
                             (struct sockaddr *)&addr, &len);
        if (n < 0) {
            if (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR) continue;
            return -1;
        }
        ++u->received;
        ++u->dequeued;
        int accepted = len >= offsetof(struct sockaddr_ll, sll_addr) &&
            addr.sll_family == AF_PACKET && addr.sll_pkttype <= PACKET_MULTICAST &&
            addr.sll_protocol == htons(v6 ? ETH_P_IPV6 : ETH_P_IP) &&
            (unsigned)addr.sll_ifindex == u->lan[slot].index &&
            (size_t)n <= sizeof(packet) &&
            udp_unpack(&row->key, &u->filter, u->lan[slot].index, packet, (size_t)n);
        if (accepted && !udp_allow(u, &row->key)) {
            ++u->limited;
            accepted = 0;
        } else if (!accepted || !udp_decode(row, packet+header, (size_t)n-header, row->key.port)) {
            ++u->rejected;
            accepted = 0;
        }
        wipe(packet, sizeof(packet));
        if (!accepted) wipe(row, sizeof(*row));
        return accepted ? 1 : 2;
    }
#else
    (void)u; (void)row;
#endif
    return 0;
}
#endif
