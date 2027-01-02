/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include "flowloom_engine.h"
#include "interfaces.h"
#ifdef NDEBUG
#undef NDEBUG
#endif
#include <assert.h>
#include <fcntl.h>
#include <poll.h>
#include <stdio.h>
#include <time.h>
typedef unsigned long long u64;
static void wipe(void *ptr, size_t n)
{
    volatile unsigned char *p = ptr;
    while (n--) *p++ = 0;
}
static u64 monotonic_ns(void)
{
    struct timespec t;
    assert(!clock_gettime(CLOCK_MONOTONIC, &t));
    return (u64)t.tv_sec * FL_SECOND_NS + (u64)t.tv_nsec;
}
#include "../trace_row.h"
#include "../trace_fields.h"
#include "../udp_trace.h"

static const unsigned char dns[] = {
    7, 9, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 4, 'T','e','s','t',
    7, 'e','x','a','m','p','l','e', 0, 0, 28, 0, 1
};
static const unsigned char stun[] = {
    0, 1, 0, 12, 0x21, 0x12, 0xa4, 0x42, 'S','E','C','R','E','T', 0,0,0,0,0,0,
    0, 6, 0, 6, 'S','E','C','R','E','T', 0,0
};
static const unsigned char turn[] = {
    0, 3, 0, 8, 0x21, 0x12, 0xa4, 0x42, 0,1,2,3,4,5,6,7,8,9,10,11,
    0, 0x19, 0, 4, 17, 0,0,0
};
static const unsigned char ntp[48] = {0x23, 0, 3, 4, [45]=9};
static const unsigned char ssdp[] =
    "M-SEARCH * HTTP/1.1\r\nHost: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\n"
    "MX: 1\r\nST: uuid:SECRET\r\nUser-Agent: SECRET\r\n\r\n";
static const unsigned char json[] = "{\"page\":2,\"password\":\"SECRET\",\"arch\":\"arm64\"}";
static const unsigned char kv[] = "page=2&limit=20&arch=arm64&token=SECRET";
static const struct fl_key ip4 = { .family = 4, .client = {127,0,0,1} };
static const struct fl_key ip6 = { .family = 6, .client = {[15] = 1} };

static struct trace_row decode(const unsigned char *p, size_t n, unsigned port, const char *want)
{
    struct trace_row r = {0};
    assert(udp_decode(&r, p, n, port) == !!want);
    if (want) {
        assert(!strcmp(want, r.protocol) && r.summary[0] && r.detail[0]);
        assert(!strstr(r.host, "SECRET") && !strstr(r.detail, "SECRET") &&
               !strstr(r.summary, "SECRET"));
        for (const char *s = r.detail; *s; ++s)
            assert((*s >= 32 && *s < 127) || *s == '\n');
    }
    return r;
}

static void decoders(void)
{
    struct trace_row r = decode(dns, sizeof(dns), 53, "DNS");
    assert(!strcmp(r.host, "test.example") && !strcmp(r.summary, "Query AAAA"));
    unsigned char b[600] = {0};
    memcpy(b, dns, sizeof(dns));
    b[11] = 1;
    unsigned char opt[] = {0,0,41,4,0,0,0,0x80,0,0,10,0,10,0,6,'S','E','C','R','E','T'};
    memcpy(b+sizeof(dns), opt, sizeof(opt));
    decode(b, sizeof(dns)+sizeof(opt), 1053, "DNS");
    decode(b, sizeof(dns)+sizeof(opt)-1, 53, NULL);
    b[sizeof(dns)+14] = 7;
    decode(b, sizeof(dns)+sizeof(opt), 53, NULL);
    memcpy(b, dns, sizeof(dns));
    b[2] = 0x81;
    decode(b, sizeof(dns), 53, NULL);
    b[2] = 1;
    b[12] = 0xc0;
    decode(b, sizeof(dns), 53, NULL);
    b[12] = 4; b[13] = '#';
    decode(b, sizeof(dns), 53, NULL);
    r = decode(stun, sizeof(stun), 3478, "STUN");
    assert(!strcmp(r.detail, "class=request\nmethod=Binding") && r.redacted);
    r = decode(turn, sizeof(turn), 3478, "TURN");
    assert(!strcmp(r.detail, "class=request\nmethod=Allocate") && r.redacted);
    printf("STUN %s, TURN %s, IDs and credentials excluded\n", "Binding request", r.summary);
    memcpy(b, stun, sizeof(stun));
    b[0] = 1;
    decode(b, sizeof(stun), 3478, NULL);
    b[0] = 0; b[23] = 9;
    decode(b, sizeof(stun), 3478, NULL);
    b[23] = 6; b[7] = 0;
    decode(b, sizeof(stun), 3478, NULL);
    memcpy(b, turn, sizeof(turn)); b[21] = 6;
    decode(b, sizeof(turn), 3478, NULL);
    decode(ntp, sizeof(ntp), 123, "NTP");
    memcpy(b, ntp, sizeof(ntp)); b[0] = 0x24;
    decode(b, sizeof(ntp), 123, NULL);
    r = decode(ssdp, sizeof(ssdp)-1, 1900, "SSDP");
    assert(strstr(r.detail, TRACE_HIDDEN));
    decode(ssdp, sizeof(ssdp)-2, 1900, NULL);
    decode(stun, sizeof(stun), 55001, "STUN");
    decode(turn, sizeof(turn), 55001, "TURN");
    decode(ntp, sizeof(ntp), 55001, "NTP");
    decode(ssdp, sizeof(ssdp)-1, 55001, "SSDP");
    r = decode(json, sizeof(json)-1, 55001, "UDP JSON");
    assert(r.redacted && strstr(r.detail, "page=2") && strstr(r.detail, "arch=arm64"));
    r = decode(kv, sizeof(kv)-1, 55001, "UDP KV");
    assert(r.redacted && strstr(r.detail, "limit=20"));
    decode(kv, sizeof(kv)-1, 3478, NULL);
    decode(kv, sizeof(kv)-1, 443, NULL);
    decode(json, sizeof(json)-2, 55001, NULL);
    decode((const unsigned char *)"token=SECRET", 12, 55001, NULL);
    decode((const unsigned char *)"Z2FyYmFnZQ==", 12, 55001, NULL);
    decode((const unsigned char *)"{\"key\":\"SECRET\"}", 16, 55001, NULL);
    decode((const unsigned char *)"page=2&token=%", 14, 55001, NULL);
    memset(b, 0xa5, sizeof(b));
    decode(b, 512, 55001, NULL);
    b[0] = 0x16; b[1] = 0xfe; b[2] = 0xfd;
    decode(b, 100, 55001, NULL);
    memset(b, ' ', sizeof(b)); memcpy(b, json, sizeof(json)-1);
    decode(b, 512, 55001, "UDP JSON");
    decode(b, 513, 55001, NULL);
    for (size_t i = 0; i < sizeof(dns); ++i) decode(dns, i, 53, NULL);
    for (size_t i = 0; i < sizeof(stun); ++i) decode(stun, i, 3478, NULL);
    for (size_t i = 0; i < sizeof(ssdp)-1; ++i) decode(ssdp, i, 1900, NULL);
    puts("DNS/EDNS, STUN/TURN, NTP, SSDP, JSON/KV redaction and size checks OK");
}

static void be16(unsigned char *p, unsigned n) { p[0] = (unsigned char)(n>>8); p[1] = (unsigned char)n; }

static void delivery(int pair[2], const struct fl_key *f, const unsigned char *p,
                     size_t n, int wanted)
{
    struct fl_key k;
    unsigned char out[640];
    assert(udp_unpack(&k, f, 1, p, n) == wanted);
    assert(send(pair[0], p, n, 0) == (ssize_t)n);
    ssize_t got = recv(pair[1], out, sizeof(out), MSG_DONTWAIT);
    if (wanted) {
        assert(got == (ssize_t)n && !memcmp(p, out, n));
        assert(k.ifindex == 1 && k.vlan == FL_UNTAGGED && k.proto == 17 && k.sport == 4040);
    } else assert(got < 0 && (errno == EAGAIN || errno == EWOULDBLOCK));
}

/* An unprivileged, local socket pair exercises the actual socket filter
 * against malformed network-layer bytes without emitting a network packet. */
static void filters(struct fl_key f)
{
    int pair[2];
    assert(!socketpair(AF_UNIX, SOCK_DGRAM, 0, pair));
    assert(udp_attach(pair[1], &f));
    unsigned char p[640] = {0};
    unsigned v6 = f.family == 6, ip = v6 ? 40 : 20, len = v6 ? 4 : 2, src = v6 ? 8 : 12;
    unsigned n = ip + 8 + sizeof(dns);
    p[0] = v6 ? 0x60 : 0x45;
    p[v6 ? 6 : 9] = 17;
    be16(p+len, n-(v6 ? 40 : 0));
    memcpy(p+src, f.client, v6 ? 16 : 4);
    be16(p+ip, 4040); be16(p+ip+2, 53); be16(p+ip+4, n-ip);
    memcpy(p+ip+8, dns, sizeof(dns));
    delivery(pair, &f, p, n, 1);
    delivery(pair, &f, p, n-1, 0);
    delivery(pair, &f, p, n+1, 0);
    for (unsigned i = 0; i < (v6 ? 16u : 4u); ++i) {
        p[src+i] ^= 1;
        delivery(pair, &f, p, n, 0);
        p[src+i] ^= 1;
    }
    p[len+1] ^= 1; delivery(pair, &f, p, n, 0); p[len+1] ^= 1;
    p[ip+5] ^= 1; delivery(pair, &f, p, n, 0); p[ip+5] ^= 1;
    p[v6 ? 6 : 9] = 6; delivery(pair, &f, p, n, 0); p[v6 ? 6 : 9] = 17;
    if (v6) {
        p[6] = 44; delivery(pair, &f, p, n, 0);
        p[6] = 0; delivery(pair, &f, p, n, 0); p[6] = 17;
    } else {
        p[6] = 0x20; delivery(pair, &f, p, n, 0); p[6] = 0;
        p[7] = 1; delivery(pair, &f, p, n, 0); p[7] = 0;
        p[0] = 0x46; delivery(pair, &f, p, n, 0); p[0] = 0x45;
        p[6] = 0x40; delivery(pair, &f, p, n, 1);
    }
    unsigned ports[] = {53, 123, 1900, 3478, 0, 443, 50000};
    for (unsigned i = 0; i < 7; ++i) {
        be16(p+ip+2, ports[i]); delivery(pair, &f, p, n, i < 4);
    }
    f.port = 50000;
    assert(udp_attach(pair[1], &f));
    delivery(pair, &f, p, n, 1);
    be16(p+ip+2, 53); delivery(pair, &f, p, n, 0);
    be16(p+ip+2, 50000);
    for (unsigned i = 512; i <= 513; ++i) {
        n = ip + 8 + i;
        be16(p+len, n-(v6 ? 40 : 0)); be16(p+ip+4, n-ip);
        delivery(pair, &f, p, n, i == 512);
    }
    close(pair[0]); close(pair[1]);
    printf("IPv%u cBPF and userspace source, port, length and fragment checks OK\n", f.family);
}

static void budgets(void)
{
    struct udp_trace u = {0};
    struct trace_row r = {0};
    struct fl_key f = ip4;
    unsigned disallow[] = {1, 443, 784, 853, 1194, 4433, 4500, 5349, 8443, 8853, 41641, 51820, 65536};
    for (unsigned i = 0; i < sizeof(disallow)/sizeof(disallow[0]); ++i)
        assert(!udp_trace_port(disallow[i]));
    assert(udp_trace_port(0) && udp_trace_port(53) && udp_trace_port(123) &&
           udp_trace_port(1024) && udp_trace_port(65535));
    assert(!udp_trace_open(&u, "lo,lo", &ip4, 128) && !u.count);
    f.client[0] = 224; assert(!udp_trace_open(&u, "lo", &f, 128));
    f.client[0] = 0; assert(!udp_trace_open(&u, "lo", &f, 128));
    f = ip6; f.client[0] = 0xff; assert(!udp_trace_open(&u, "lo", &f, 128));
    memset(f.client, 0, 16); assert(!udp_trace_open(&u, "lo", &f, 128));
    assert(!u.count && !udp_trace_next(&u, &r));
    for (unsigned i = 0; i < UDP_TRACE_RATE+10; ++i) {
        assert(udp_budget(&u, 1000) == (i < UDP_TRACE_RATE));
        assert(udp_allow(&u, &ip4) == (i < UDP_TRACE_PER_FLOW));
        ++u.received;
    }
    assert(udp_budget(&u, FL_SECOND_NS) && !u.received && udp_allow(&u, &ip4));
    printf("Fixed overload budgets OK, sampler=%zu bytes, row=%zu bytes\n", sizeof(u), sizeof(r));
}
static int receive(struct udp_trace *u, struct trace_row *r)
{
    struct pollfd p = { .fd = u->lan[0].fd, .events = POLLIN };
    assert(poll(&p, 1, 1000) == 1);
    memset(r, 0, sizeof(*r));
    return udp_trace_next(u, r);
}

static void transmit(int fd, int v6, unsigned port, const void *bytes, size_t len)
{
    struct sockaddr_in v4dst = { .sin_family = AF_INET, .sin_port = htons(port),
                                  .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
    struct sockaddr_in6 v6dst = { .sin6_family = AF_INET6, .sin6_port = htons(port),
                                  .sin6_addr = IN6ADDR_LOOPBACK_INIT };
    const struct sockaddr *dst = v6 ? (struct sockaddr *)&v6dst : (struct sockaddr *)&v4dst;
    assert(sendto(fd, bytes, len, 0, dst, v6 ? sizeof(v6dst) : sizeof(v4dst)) == (ssize_t)len);
}

/* Restrict the optional live check to a receiver this process binds on lo.
 * No well-known services or other hosts receive test datagrams. */
static void paced(struct fl_key f, int tx, unsigned rate, int alternate)
{
    struct udp_trace u = {0};
    struct trace_row r = {0};
    int v6 = f.family == 6;
    int alt = alternate ? socket(v6 ? AF_INET6 : AF_INET, SOCK_DGRAM, 0) : tx;
    assert(alt >= 0 && udp_trace_open(&u, "lo", &f, 128));
    u64 start = monotonic_ns();
    unsigned total = rate*2;
    for (unsigned i = 0; i < total; ++i) {
        struct timespec ts;
        u64 due = start + i*FL_SECOND_NS/rate;
        ts.tv_sec = (time_t)(due/FL_SECOND_NS); ts.tv_nsec = (long)(due%FL_SECOND_NS);
        assert(!clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL));
        transmit(i%2 ? alt : tx, v6, f.port, json, sizeof(json)-1);
        assert(receive(&u, &r) == 1 && !strcmp(r.protocol, "UDP JSON"));
    }
    udp_trace_stats(&u);
    assert(u.dequeued == total && !u.rejected && !u.limited && !u.dropped);
    printf("IPv%u %u/s %s source ports, %llu/%u received, zero losses\n",
           f.family, rate, alternate ? "alternating" : "fixed", u.dequeued, total);
    udp_trace_close(&u);
    if (alternate) close(alt);
}

static void loopback(struct fl_key f)
{
    int v6 = f.family == 6, family = v6 ? AF_INET6 : AF_INET;
    struct udp_trace u = {0};
    struct trace_row r = {0};
    int tx = socket(family, SOCK_DGRAM, 0), sink = socket(family, SOCK_DGRAM, 0);
    if (v6 && tx < 0 && errno == EAFNOSUPPORT) { puts("SKIP IPv6 disabled"); return; }
    assert(tx >= 0 && sink >= 0);
    union { struct sockaddr_in v4; struct sockaddr_in6 v6; } dst = {0};
    socklen_t len = v6 ? sizeof(dst.v6) : sizeof(dst.v4);
    if (v6) {
        dst.v6.sin6_family = AF_INET6;
        dst.v6.sin6_addr = in6addr_loopback;
    } else {
        dst.v4.sin_family = AF_INET;
        dst.v4.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    }
    int rc = bind(sink, (struct sockaddr *)&dst, len);
    if (rc && v6 && errno == EADDRNOTAVAIL) {
        close(tx); close(sink); puts("SKIP IPv6 loopback disabled"); return;
    }
    assert(!rc && !getsockname(sink, (struct sockaddr *)&dst, &len));
    f.port = ntohs(v6 ? dst.v6.sin6_port : dst.v4.sin_port);
    if (!udp_trace_port(f.port)) { close(tx); close(sink); loopback(f); return; }
    assert(!udp_trace_open(&u, "lo,flnonexistent", &f, 128) && !u.count);
    assert(udp_trace_open(&u, "lo", &f, 128) && u.count == 1);
    int fd = u.lan[0].fd, bound = 0;
    socklen_t size = sizeof(bound);
    assert(!getsockopt(fd, SOL_SOCKET, SO_RCVBUF, &bound, &size));
    assert(bound > 0 && bound <= (int)(2 * 128 * UDP_TRACE_QUEUE_UNIT));
    assert((fcntl(fd, F_GETFD) & FD_CLOEXEC) && (fcntl(fd, F_GETFL) & O_NONBLOCK));
    assert(!udp_trace_open(&u, "lo", &f, 128) && u.count == 1);
    if (!v6) {
        int other = socket(AF_INET, SOCK_DGRAM, 0);
        struct sockaddr_in alt = { .sin_family = AF_INET, .sin_addr.s_addr = htonl(0x7f000002) };
        assert(other >= 0 && !bind(other, (struct sockaddr *)&alt, sizeof(alt)));
        transmit(other, v6, f.port, kv, sizeof(kv)-1);
        close(other);
    }
    unsigned char big[513];
    memset(big, ' ', sizeof(big)); memcpy(big, json, sizeof(json)-1);
    transmit(tx, v6, f.port, big, sizeof(big));
    transmit(tx, v6, f.port, dns, sizeof(dns));
    assert(receive(&u, &r) == 1 && !strcmp(r.protocol, "DNS") && r.key.port == f.port &&
           r.key.ifindex == if_nametoindex("lo") && u.received == 1);
    transmit(tx, v6, f.port, kv, sizeof(kv)-1);
    assert(receive(&u, &r) == 1 && !strcmp(r.protocol, "UDP KV") && r.redacted);
    transmit(tx, v6, f.port, "opaque", 6);
    assert(receive(&u, &r) == 2 && !r.protocol[0] && !r.key.port && !r.detail[0]);
    udp_trace_stats(&u);
    assert(u.dequeued == 3 && !u.dropped && !u.limited && u.rejected == 1);
    udp_trace_close(&u);
    assert(udp_trace_open(&u, "lo", &f, 128));
    fd = u.lan[0].fd;
    /* Fill the bounded queue and verify the receive budget separately.
     * A clock rollover cannot make this check depend on VM speed. */
    for (unsigned i = 0; i < 200; ++i) transmit(tx, v6, f.port, json, sizeof(json)-1);
    unsigned drained = 0, accepted = 0;
    for (;;) {
        memset(&r, 0, sizeof(r));
        rc = udp_trace_next(&u, &r);
        if (rc <= 0 || drained == 200) break;
        ++drained;
        accepted += rc == 1;
    }
    udp_trace_stats(&u);
    u64 drops = u.dropped, limited = u.limited;
    udp_trace_stats(&u);
    assert(drops == u.dropped && !u.rejected && u.dequeued == drained &&
           accepted + limited == drained && drained + drops <= 200);
    printf("IPv%u burst dropped=%llu limited=%llu decoded=%u queue_remaining=%llu\n",
           f.family, drops, limited, accepted, 200u-drained-drops);
    assert(rc == 0 && drained > 0 && drained < 200);
    udp_trace_close(&u);
    assert(!u.count && !u.received && !u.filter.family && !udp_trace_next(&u, &r));
    assert(fcntl(fd, F_GETFD) == -1 && errno == EBADF);
    udp_trace_close(&u);
    assert(udp_trace_open(&u, "lo", &f, 128) && !udp_trace_next(&u, &r));
    udp_trace_close(&u);
    for (unsigned capacity = 32; capacity <= 64; capacity *= 2) {
        assert(udp_trace_open(&u, "lo", &f, capacity));
        int low = 0;
        assert(!getsockopt(u.lan[0].fd, SOL_SOCKET, SO_RCVBUF, &low, &size));
        assert(low > 0 && low <= (int)(capacity * 2 * UDP_TRACE_QUEUE_UNIT));
        udp_trace_close(&u);
    }
    paced(f, tx, 20, 0);
    paced(f, tx, 50, 0);
    paced(f, tx, 50, 1);
    close(tx); close(sink);
    printf("IPv%u AF_PACKET lo, SO_RCVBUF=%d, burst read=%u/200, close/reopen OK\n",
           f.family, bound, drained);
}

int main(void)
{
    setbuf(stdout, NULL);
    decoders();
    budgets();
    filters(ip4);
    filters(ip6);
    int raw = socket(AF_PACKET, SOCK_DGRAM, 0);
    if (raw < 0 && (errno == EPERM || errno == EACCES || errno == EAFNOSUPPORT))
        puts("SKIP AF_PACKET loopback, kernel support or CAP_NET_RAW unavailable");
    else {
        assert(raw >= 0);
        close(raw);
        loopback(ip4);
        loopback(ip6);
    }
    puts("UDP diagnostics tests passed");
    return 0;
}
