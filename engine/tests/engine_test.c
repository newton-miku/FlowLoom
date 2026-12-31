#include "flowloom_engine.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static void write16(uint8_t *p, uint16_t n)
{
    p[0] = (uint8_t)(n >> 8u);
    p[1] = (uint8_t)n;
}

static size_t make_tls(uint8_t *b, size_t cap, const char *host, int ech)
{
    size_t n = 0u;
    size_t body_start;
    size_t ext_start;
    size_t host_len = strlen(host);
    assert(cap >= 256u && host_len < 64u);
    b[n++] = 22u; b[n++] = 3u; b[n++] = 3u; b[n++] = 0u; b[n++] = 0u;
    b[n++] = 1u; body_start = n; n += 3u;
    b[n++] = 3u; b[n++] = 3u; memset(b + n, 0, 32u); n += 32u;
    b[n++] = 0u;
    write16(b + n, 2u); n += 2u; b[n++] = 0x13u; b[n++] = 0x01u;
    b[n++] = 1u; b[n++] = 0u;
    ext_start = n; n += 2u;
    write16(b + n, 0u); n += 2u; write16(b + n, (uint16_t)(5u + host_len)); n += 2u;
    write16(b + n, (uint16_t)(3u + host_len)); n += 2u; b[n++] = 0u;
    write16(b + n, (uint16_t)host_len); n += 2u; memcpy(b + n, host, host_len); n += host_len;
    if (ech) {
        write16(b + n, 0xfe0du); n += 2u; write16(b + n, 1u); n += 2u; b[n++] = 0u;
    }
    write16(b + ext_start, (uint16_t)(n - ext_start - 2u));
    b[body_start] = (uint8_t)((n - body_start - 3u) >> 16u);
    b[body_start + 1u] = (uint8_t)((n - body_start - 3u) >> 8u);
    b[body_start + 2u] = (uint8_t)(n - body_start - 3u);
    write16(b + 3u, (uint16_t)(n - 5u));
    return n;
}

static size_t split_tls_records(uint8_t *out, size_t cap,
                                const uint8_t *single, size_t n, size_t split)
{
    size_t payload = n - 5u;
    assert(n >= 5u && split > 0u && split < payload);
    assert(cap >= n + 5u);
    memcpy(out, single, 3u);
    write16(out + 3u, (uint16_t)split);
    memcpy(out + 5u, single + 5u, split);
    size_t second = 5u + split;
    memcpy(out + second, single, 3u);
    write16(out + second + 3u, (uint16_t)(payload - split));
    memcpy(out + second + 5u, single + 5u + split, payload - split);
    return n + 5u;
}

static void test_http_and_overlap(void)
{
    const char request[] = "GET / HTTP/1.1\r\nHost: API.GITHUB.COM:443\r\n\r\n";
    struct flowloom_engine e;
    struct flowloom_result result;
    size_t n = strlen(request);
    flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_HTTP, 80u);
    assert(flowloom_engine_feed(&e, 20u, request + 20u, n - 20u, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_feed(&e, 0u, request, 20u, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_IDENTIFIED);
    assert(strcmp(result.host, "api.github.com") == 0);
    assert(result.learnable != 0u);

    flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_HTTP, 80u);
    assert(flowloom_engine_feed(&e, 0u, "abc", 3u, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_feed(&e, 1u, "x", 1u, 0u) == FLOWLOOM_CONFLICT);
    assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_CONFLICT);
    assert(result.reason == FLOWLOOM_REASON_OVERLAP);
}

static void test_tls_and_ech(void)
{
    uint8_t packet[256], records[256];
    size_t n = make_tls(packet, sizeof(packet), "api.github.com", 0);
    struct flowloom_engine e;
    struct flowloom_result result;
    flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_TLS, 443u);
    assert(flowloom_engine_feed(&e, 0u, packet, n / 2u, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_feed(&e, (uint32_t)(n / 2u), packet + n / 2u,
                                n - n / 2u, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_IDENTIFIED);
    assert(strcmp(result.host, "api.github.com") == 0);

    {
        const size_t splits[] = {1u, 2u, 3u, 4u, 20u,  n - 6u};
        for (size_t i = 0u; i < sizeof(splits) / sizeof(splits[0]); ++i) {
            n = split_tls_records(records, sizeof(records), packet, n, splits[i]);
            flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_TLS, 443u);
            assert(flowloom_engine_feed(&e, 0u, records, n, 0u) == FLOWLOOM_PENDING);
            assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_IDENTIFIED);
            assert(strcmp(result.host, "api.github.com") == 0);
            n = make_tls(packet, sizeof(packet), "api.github.com", 0);
        }
    }

    n = make_tls(packet, sizeof(packet), "api.github.com", 1);
    flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_TLS, 443u);
    assert(flowloom_engine_feed(&e, 0u, packet, n, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_UNKNOWN);
    assert(result.reason == FLOWLOOM_REASON_ECH);
}

static void test_http_duplicate_and_endpoint(void)
{
    const char bad[] = "GET / HTTP/1.1\r\nHost: a.example\r\nHost: b.example\r\n\r\n";
    struct flowloom_engine e;
    struct flowloom_result result;
    struct flowloom_endpoint ep = {4u, {119u, 29u, 29u, 29u}, 17u, 53u};
    struct flowloom_endpoint_result endpoint_result;
    flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_HTTP, 80u);
    assert(flowloom_engine_feed(&e, 0u, bad, strlen(bad), 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_UNKNOWN);
    assert(result.reason == FLOWLOOM_REASON_MALFORMED);
    assert(flowloom_endpoint_lookup(&ep, &endpoint_result) == 1);
    assert(endpoint_result.provider_id == 1u);
    ep.address[0] = 1u;
    assert(flowloom_endpoint_lookup(&ep, &endpoint_result) == 0);
}

int main(void)
{
    test_http_and_overlap();
    test_tls_and_ech();
    test_http_duplicate_and_endpoint();
    puts("engine tests passed");
    return 0;
}






