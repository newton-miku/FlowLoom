/* SPDX-License-Identifier: GPL-2.0-only */
/* Small, deterministic CPU benchmark for the engine API.
 * Build with the same sources and flags for baseline and candidate. */
#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif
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
    uint64_t ticks = (uint64_t)now.QuadPart;
    uint64_t hz = (uint64_t)frequency.QuadPart;
    return ticks / hz * 1000000000ull + (ticks % hz) * 1000000000ull / hz;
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
    uint32_t expected;
};

static const struct host_case host_cases[] = {
    {"api.github.com", 443u, FL_TLS, 1001},
    {"raw.githubusercontent.com", 443u, FL_TLS, 1001},
    {"login.weixin.qq.com", 443u, FL_TLS, 1012},
    {"deep.login.weixin.qq.com", 443u, FL_TLS, 1012},
    {"api100-eeft-gateway-quic-v6-lf.feishu.cn", 443u, FL_TLS, 1002},
    {"settings-bd.feishu.cn", 443u, FL_TLS, 1002},
    {"api.oopz.cn", 443u, FL_TLS, 1127},
    {"dns.google", 853u, FL_TLS, 2003},
    {"www.doubao.com", 443u, FL_TLS, 1003},
    {"unlisted.example", 443u, FL_TLS, 0},
    {"wechat.com.invalid", 443u, FL_TLS, 0},
    {"API.GITHUB.COM.", 80u, FL_HTTP, 1001},
    {"www.feishu.cn", 80u, FL_HTTP, 1002},
    {"file2.wx.qq.com", 80u, FL_HTTP, 1012},
    {"unlisted.feishu.cn", 80u, FL_HTTP, 0},
    {"tajs.qq.com", 443u, FL_TLS, 0},
    {"log.zijieapi.com", 443u, FL_TLS, 0},
    {"login.weixin.qq.com.invalid", 443u, FL_TLS, 0},
    {"api.github.com", 853u, FL_TLS, 0},
    {"not-oopz.cn", 80u, FL_HTTP, 0},
};

static void report(const char *name, uint64_t elapsed, unsigned rounds,
                   unsigned hits)
{
    printf("%s,%u,%u,%llu,%llu\n", name, rounds, hits,
           (unsigned long long)elapsed,
           (unsigned long long)(elapsed / rounds));
}

static void bench_host(const struct fl_rules *rules, unsigned rounds, int index_only)
{
    struct fl_result out;
    unsigned hits = 0u;
    uint64_t start = clock_ns();
    for (unsigned i = 0u; i < rounds; ++i) {
        const struct host_case *c = &host_cases[i %
            (sizeof(host_cases) / sizeof(host_cases[0]))];
        if (index_only) {
            struct didx_result match;
            int rc = didx_lookup(&rules->file.view, c->host, strlen(c->host),
                                 c->evidence, c->port, &match);
            if (match.app_id != c->expected || rc != (c->expected ? DIDX_HIT : DIDX_MISS)) abort();
            hits += rc == DIDX_HIT;
            sink += match.app_id + match.rule_id;
        } else {
            int rc = fl_host(rules, c->host, strlen(c->host), c->port, c->evidence, &out);
            if (out.service_id != c->expected || rc != (c->expected ? FL_HIT : FL_UNKNOWN)) abort();
            hits += rc == FL_HIT;
            sink += out.service_id + out.rule_id + out.host[0];
        }
    }
    report(index_only ? "didx" : "fl_host", clock_ns() - start, rounds, hits);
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
        if (result != FL_MORE || fl_finish(rules, &handshake, &out) != FL_HIT ||
            out.service_id != 1001) abort();
        result = out.status;
        hits += (unsigned)(result == FL_HIT);
        sink += out.service_id + out.rule_id;
    }
    report("http", clock_ns() - start, rounds, hits);
}

enum pattern { PATTERN_SHORT, PATTERN_LARGE, PATTERN_REVERSE,
               PATTERN_RETRANSMIT, PATTERN_CONFLICT };

static void bench_tls(const struct fl_rules *rules, unsigned rounds, enum pattern pattern)
{
    const char *labels[] = {"tls", "tls_4096", "reverse_4096", "repeat_4096", "conflict_4096"};
    uint8_t packet[FLOWLOOM_MAX_HANDSHAKE] = {0};
    size_t n = client_hello(packet, sizeof(packet), "api.github.com");
    if (pattern != PATTERN_SHORT) {
        write_be16(packet + n, 21);  /* padding extension */
        write_be16(packet + n + 2, (uint16_t)(sizeof(packet) - n - 4));
        n = sizeof(packet);
        write_be16(packet + 3, (uint16_t)(n - 5));
        write_be16(packet + 7, (uint16_t)(n - 9));
        write_be16(packet + 50, (uint16_t)(n - 52));
    }
    uint8_t repeat[FLOWLOOM_MAX_HANDSHAKE];
    memcpy(repeat, packet, n);
    if (pattern == PATTERN_CONFLICT) repeat[n - 1] ^= 1;
    unsigned hits = 0u;
    uint64_t start = clock_ns();
    for (unsigned i = 0u; i < rounds; ++i) {
        struct fl_handshake handshake = {0};
        struct fl_result out;
        unsigned fragments = pattern == PATTERN_SHORT ? 1 : 3;
        for (unsigned j = 0; j < fragments; j++) {
            unsigned part = pattern == PATTERN_REVERSE ? fragments - j - 1 : j;
            unsigned off = (unsigned)n * part / fragments;
            unsigned end = (unsigned)n * (part + 1) / fragments;
            if (fl_buffer(rules, &handshake, off, packet + off,
                          end - off, 443u, FL_TLS) != FL_MORE) abort();
        }
        if (pattern == PATTERN_RETRANSMIT || pattern == PATTERN_CONFLICT) {
            if (fl_buffer(rules, &handshake, 0, repeat, n, 443u, FL_TLS) !=
                (pattern == PATTERN_CONFLICT ? FL_CONFLICT : FL_MORE)) abort();
        }
        int rc = fl_finish(rules, &handshake, &out);
        if (pattern == PATTERN_CONFLICT) {
            if (rc != FL_CONFLICT || out.service_id || out.host[0] || out.rule_id) abort();
        } else if (rc != FL_HIT || out.service_id != 1001) abort();
        hits += rc == FL_HIT;
        sink += out.service_id + out.rule_id;
    }
    report(labels[pattern], clock_ns() - start, rounds, hits);
}

static void bench_endpoint(const struct fl_rules *rules, unsigned rounds)
{
    static const struct {
        int family;
        uint8_t address[16];
        int protocol;
        uint16_t port;
        uint32_t expected;
    } cases[] = {
        {4, {119,29,29,29}, 17, 53, 2001}, {4, {223,5,5,5}, 17, 53, 2002},
        {4, {1,1,1,1}, 6, 853, 2004}, {4, {1,1,1,1}, 17, 853, 0},
        {4, {192,0,2,1}, 17, 443, 0}, {6, {0x24,2,0x4e,0}, 17, 53, 2001},
        {6, {0x20,1,0x0d,0xb8}, 6, 22, 0}, {6, {0x24,2,0x4e,0}, 17, 5353, 0}
    };
    unsigned hits = 0;
    uint64_t start = clock_ns();
    for (unsigned i = 0u; i < rounds; ++i) {
        unsigned j = i % (sizeof(cases) / sizeof(cases[0]));
        struct fl_result out;
        int rc = fl_endpoint(rules, cases[j].family, cases[j].address,
                             cases[j].protocol, cases[j].port, &out);
        if (rc != (cases[j].expected ? FL_HIT : FL_UNKNOWN) ||
            out.service_id != cases[j].expected || out.learnable) abort();
        hits += rc == FL_HIT;
        sink += out.service_id + out.rule_id;
    }
    report("endpoint", clock_ns() - start, rounds, hits);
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
}

int main(int argc, char **argv)
{
    struct fl_rules rules = {0};
    unsigned rounds = argc > 2 ? (unsigned)strtoul(argv[2], NULL, 10) : 1000000u;
    if (argc < 2 || !rounds || !fl_rules_open(&rules, argv[1], 64u << 20)) return 2;
    printf("bytes,%zu,%zu,%zu,%zu\n", sizeof(struct fl_rules),
           sizeof(struct fl_handshake), sizeof(struct fl_result), rules.file.size);
    puts("workload,rounds,hits,elapsed_ns,ns_per_call");
    bench_host(&rules, rounds, 1);
    bench_host(&rules, rounds, 0);
    bench_endpoint(&rules, rounds);
    bench_http(&rules, rounds);
    bench_tls(&rules, rounds, PATTERN_SHORT);
    bench_tls(&rules, rounds, PATTERN_LARGE);
    bench_tls(&rules, rounds / 20 + 1, PATTERN_REVERSE);
    bench_tls(&rules, rounds / 20 + 1, PATTERN_RETRANSMIT);
    bench_tls(&rules, rounds / 20 + 1, PATTERN_CONFLICT);
    bench_init(rounds);
    fl_rules_close(&rules);
    fprintf(stderr, "sink=%llu\n", (unsigned long long)sink);
    return 0;
}
