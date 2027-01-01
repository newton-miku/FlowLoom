/* SPDX-License-Identifier: GPL-2.0-only */
/* Small, deterministic CPU benchmark for the engine API.
 * Build with the same sources and flags for baseline and candidate. */
#include "flowloom_fl.h"
#include "flowloom_engine.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <windows.h>
static uint64_t clock_ns(void)
{
    LARGE_INTEGER now, frequency;
    QueryPerformanceCounter(&now);
    QueryPerformanceFrequency(&frequency);
    return (uint64_t)((now.QuadPart * 1000000000ull) /
                      (uint64_t)frequency.QuadPart);
}
#else
#include <time.h>
static uint64_t clock_ns(void)
{
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (uint64_t)now.tv_sec * 1000000000ull + (uint64_t)now.tv_nsec;
}
#endif

static volatile uint64_t sink;

static void write_be16(uint8_t *p, uint16_t value)
{
    p[0] = (uint8_t)(value >> 8u);
    p[1] = (uint8_t)value;
}

static size_t client_hello(uint8_t *packet, size_t capacity, const char *host)
{
    size_t n = 0u, body_start, extensions_start, host_len = strlen(host);
    if (capacity < 256u || host_len >= 128u) return 0u;
    packet[n++] = 22u; packet[n++] = 3u; packet[n++] = 3u;
    packet[n++] = 0u; packet[n++] = 0u;
    packet[n++] = 1u; body_start = n; n += 3u;
    packet[n++] = 3u; packet[n++] = 3u;
    memset(packet + n, 0, 32u); n += 32u;
    packet[n++] = 0u;
    write_be16(packet + n, 2u); n += 2u;
    packet[n++] = 0x13u; packet[n++] = 0x01u;
    packet[n++] = 1u; packet[n++] = 0u;
    extensions_start = n; n += 2u;
    write_be16(packet + n, 0u); n += 2u;
    write_be16(packet + n, (uint16_t)(5u + host_len)); n += 2u;
    write_be16(packet + n, (uint16_t)(3u + host_len)); n += 2u;
    packet[n++] = 0u;
    write_be16(packet + n, (uint16_t)host_len); n += 2u;
    memcpy(packet + n, host, host_len); n += host_len;
    write_be16(packet + extensions_start, (uint16_t)(n - extensions_start - 2u));
    packet[body_start] = (uint8_t)((n - body_start - 3u) >> 16u);
    packet[body_start + 1u] = (uint8_t)((n - body_start - 3u) >> 8u);
    packet[body_start + 2u] = (uint8_t)(n - body_start - 3u);
    write_be16(packet + 3u, (uint16_t)(n - 5u));
    return n;
}

struct host_case {
    const char *host;
    uint16_t port;
    int evidence;
};

static const struct host_case host_cases[] = {
    {"api.github.com", 443u, FL_TLS},
    {"raw.githubusercontent.com", 443u, FL_TLS},
    {"login.weixin.qq.com", 443u, FL_TLS},
    {"deep.login.weixin.qq.com", 443u, FL_TLS},
    {"api100-eeft-gateway-quic-v6-lf.feishu.cn", 443u, FL_TLS},
    {"settings-bd.feishu.cn", 443u, FL_TLS},
    {"api.oopz.cn", 443u, FL_TLS},
    {"dns.google", 853u, FL_TLS},
    {"www.doubao.com", 443u, FL_TLS},
    {"unlisted.example", 443u, FL_TLS},
    {"wechat.com.invalid", 443u, FL_TLS},
    {"API.GITHUB.COM.", 80u, FL_HTTP},
    {"www.feishu.cn", 80u, FL_HTTP},
    {"file2.wx.qq.com", 80u, FL_HTTP},
    {"unlisted.feishu.cn", 80u, FL_HTTP},
};

static void report(const char *name, uint64_t elapsed, unsigned rounds,
                   unsigned hits)
{
    printf("%s,%u,%u,%llu,%llu\n", name, rounds, hits,
           (unsigned long long)elapsed,
           (unsigned long long)(elapsed / rounds));
}

static void bench_host(const struct fl_rules *rules, unsigned rounds)
{
    struct fl_result out;
    unsigned hits = 0u;
    uint64_t start = clock_ns();
    for (unsigned i = 0u; i < rounds; ++i) {
        const struct host_case *c = &host_cases[i %
            (sizeof(host_cases) / sizeof(host_cases[0]))];
        int result = fl_host(rules, c->host, strlen(c->host), c->port,
                             c->evidence, &out);
        hits += (unsigned)(result == FL_HIT);
        sink += out.service_id + out.rule_id + out.host[0];
    }
    report("fl_host", clock_ns() - start, rounds, hits);
}

static void bench_http(const struct fl_rules *rules, unsigned rounds)
{
    static const char request[] =
        "GET / HTTP/1.1\r\nHost: api.github.com\r\n\r\n";
    unsigned hits = 0u;
    uint64_t start = clock_ns();
    for (unsigned i = 0u; i < rounds; ++i) {
        struct fl_handshake handshake = {0};
        struct fl_result out;
        int result = fl_buffer(rules, &handshake, 0u, request,
                               sizeof(request) - 1u, 80u, FL_HTTP);
        if (result == FL_MORE) result = fl_finish(rules, &handshake, &out);
        hits += (unsigned)(result == FL_HIT);
        sink += out.service_id + out.rule_id;
    }
    report("http", clock_ns() - start, rounds, hits);
}

static void bench_tls(const struct fl_rules *rules, unsigned rounds)
{
    uint8_t packet[512];
    const size_t packet_size = client_hello(packet, sizeof(packet),
                                            "api.github.com");
    unsigned hits = 0u;
    uint64_t start = clock_ns();
    for (unsigned i = 0u; i < rounds; ++i) {
        struct fl_handshake handshake = {0};
        struct fl_result out;
        int result = fl_buffer(rules, &handshake, 0u, packet, packet_size,
                               443u, FL_TLS);
        if (result == FL_MORE) result = fl_finish(rules, &handshake, &out);
        hits += (unsigned)(result == FL_HIT);
        sink += out.service_id + out.rule_id;
    }
    report("tls", clock_ns() - start, rounds, hits);
}

static void bench_init(unsigned rounds)
{
    uint64_t start = clock_ns();
    for (unsigned i = 0u; i < rounds; ++i) {
        struct flowloom_engine engine;
        flowloom_engine_init(&engine, NULL, FLOWLOOM_PROTO_TLS, 443u);
        sink += engine.port + engine.protocol_hint + engine.max_end;
    }
    report("init", clock_ns() - start, rounds, 0u);
    printf("engine_size,%zu\n", sizeof(struct flowloom_engine));
}

int main(int argc, char **argv)
{
    struct fl_rules rules = {0};
    unsigned rounds = argc > 2 ? (unsigned)strtoul(argv[2], NULL, 10) : 1000000u;
    if (argc < 2 || !fl_rules_open(&rules, argv[1], 64u << 20)) return 2;
    puts("workload,rounds,hits,elapsed_ns,ns_per_call");
    bench_host(&rules, rounds);
    bench_http(&rules, rounds);
    bench_tls(&rules, rounds);
    bench_init(rounds);
    fl_rules_close(&rules);
    fprintf(stderr, "sink=%llu\n", (unsigned long long)sink);
    return 0;
}
