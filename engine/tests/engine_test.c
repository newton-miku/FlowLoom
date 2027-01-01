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

static void test_retransmit_ranges(void)
{
    const char request[] = "GET / HTTP/1.1\r\nHost: api.github.com\r\n\r\n";
    struct flowloom_engine e;
    struct flowloom_result result;
    size_t n = strlen(request);

    flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_HTTP, 80u);
    assert(flowloom_engine_feed(&e, 0u, request, n, 0u) == FLOWLOOM_PENDING);
    /* A byte-identical full retransmission is harmless. */
    assert(flowloom_engine_feed(&e, 0u, request, n, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_IDENTIFIED);
    assert(!strcmp(result.host, "api.github.com"));

    flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_HTTP, 80u);
    assert(flowloom_engine_feed(&e, 0u, request, 12u, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_feed(&e, 8u, request + 8u, n - 8u, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_feed(&e, 0u, request, 12u, 0u) == FLOWLOOM_PENDING);
    assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_IDENTIFIED);
    assert(!strcmp(result.host, "api.github.com"));

    flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_HTTP, 80u);
    assert(flowloom_engine_feed(&e, 0u, request, n, 0u) == FLOWLOOM_PENDING);
    {
        char changed[sizeof(request)];
        memcpy(changed, request, n);
        changed[n / 2u] ^= 1;
        assert(flowloom_engine_feed(&e, 0u, changed, n, 0u) == FLOWLOOM_CONFLICT);
        assert(flowloom_engine_finish(&e, &result) == FLOWLOOM_CONFLICT);
    }
}
static void check_prefix(const void *packet, size_t n, uint8_t protocol, uint16_t reason)
{
    struct flowloom_engine e;
    struct flowloom_result result;
    flowloom_engine_init(&e, NULL, protocol, protocol == FLOWLOOM_PROTO_TLS ? 443u : 80u);
    assert(flowloom_engine_feed(&e, 0u, packet, n, 0u) == FLOWLOOM_PENDING);
    int status = reason == FLOWLOOM_REASON_NONE ? FLOWLOOM_IDENTIFIED : FLOWLOOM_UNKNOWN;
    int interim = reason == FLOWLOOM_REASON_TRUNCATED ? FLOWLOOM_PENDING : status;
    assert(flowloom_engine_result(&e, &result) == interim && result.reason == reason);
    assert(flowloom_engine_finish(&e, &result) == status && result.reason == reason);
    if (status == FLOWLOOM_IDENTIFIED) {
        assert(!strcmp(result.host, "api.github.com") && result.learnable);
        assert(result.evidence == (result.protocol == FLOWLOOM_PROTO_TLS ? DIDX_TLS_TCP : DIDX_HTTP_TCP));
    } else {
        assert(!result.host[0] && !result.evidence && !result.learnable);
        assert(!result.app_id && !result.rule_id);
    }
}

static void test_tls_and_ech(void)
{
    uint8_t packet[256], records[512];
    for (int ech = 0; ech <= 1; ++ech) {
        size_t n = make_tls(packet, sizeof(packet), "Api.GitHub.com", ech);
        uint16_t reason = ech ? FLOWLOOM_REASON_ECH : FLOWLOOM_REASON_NONE;
        check_prefix(packet, n, FLOWLOOM_PROTO_NONE, reason);
        for (size_t split = 1; split < n - 5u; ++split) {
            size_t size = split_tls_records(records, sizeof(records), packet, n, split);
            check_prefix(records, size, FLOWLOOM_PROTO_TLS, reason);
            check_prefix(records, size - 1u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_TRUNCATED);
            /* TCP may deliver the later record first, or repeat identical bytes. */
            size_t second = 5u + split;
            struct flowloom_engine e;
            struct flowloom_result out;
            flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_TLS, 443u);
            assert(flowloom_engine_feed(&e, (uint32_t)second, records + second,
                                        size - second, 0u) == FLOWLOOM_PENDING);
            assert(flowloom_engine_result(&e, &out) == FLOWLOOM_PENDING);
            assert(out.reason == FLOWLOOM_REASON_TRUNCATED && !out.evidence);
            assert(flowloom_engine_feed(&e, 0u, records, second + 1u, 0u) == FLOWLOOM_PENDING);
            assert(flowloom_engine_finish(&e, &out) == (ech ? FLOWLOOM_UNKNOWN : FLOWLOOM_IDENTIFIED));
            assert(out.reason == reason);
        }
        size_t used = 0;
        for (size_t i = 5; i < n; ++i) {
            assert(used + 6u <= sizeof(records));
            memcpy(records + used, packet, 3u);
            write16(records + used + 3u, 1u);
            records[used + 5u] = packet[i];
            used += 6u;
        }
        for (size_t i = 0; i < used; ++i)
            check_prefix(records, i, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_TRUNCATED);
        check_prefix(records, used, FLOWLOOM_PROTO_TLS, reason);
    }
    /* ECH before SNI must suppress the outer name too. */
    size_t n = make_tls(packet, sizeof(packet), "api.github.com", 1);
    memcpy(records, packet, 52u);
    memcpy(records + 52u, packet + n - 5u, 5u);
    memcpy(records + 57u, packet + 52u, n - 57u);
    check_prefix(records, n, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_ECH);
}

static void set_hello_lengths(uint8_t *packet, size_t n)
{
    write16(packet + 3u, (uint16_t)(n - 5u));
    write16(packet + 7u, (uint16_t)(n - 9u));
    if (n >= 52u) write16(packet + 50u, (uint16_t)(n - 52u));
}

static void test_tls_lengths(void)
{
    uint8_t packet[FLOWLOOM_MAX_HANDSHAKE], records[256];
    const uint8_t changes[][2] = {
        {0, 23}, {1, 1}, {2, 4}, {4, 0}, {5, 2}, {8, 65}, {9, 2}, {10, 4},
        {43, 33}, {45, 0}, {45, 1}, {45, 255}, {48, 0}, {48, 255},
        {51, 22}, {51, 24}, {55, 18}, {55, 20}, {57, 16}, {57, 18},
        {58, 1}, {60, 0}, {60, 13}, {60, 15}, {61, '-'}, {61, 0}, {74, '.'}
    };
    size_t n = make_tls(packet, sizeof(packet), "api.github.com", 0);
    assert(n == 75u);
    for (size_t i = 0; i < sizeof(changes) / sizeof(changes[0]); ++i) {
        uint8_t *field = packet + changes[i][0], saved = *field;
        *field = changes[i][1];
        check_prefix(packet, n, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_MALFORMED);
        *field = saved;
    }
    size_t size = split_tls_records(records, sizeof(records), packet, n, 2u);
    records[7] = 23u;
    check_prefix(records, size, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_MALFORMED);
    records[7] = 22u;
    write16(records + 10u, FLOWLOOM_MAX_HANDSHAKE - 5u);
    check_prefix(records, size, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_BUDGET);
    write16(packet + 3u, 16384u);
    check_prefix(packet, 5u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_BUDGET);
    write16(packet + 3u, 16385u);
    check_prefix(packet, 5u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_MALFORMED);
    set_hello_lengths(packet, n);
    packet[6] = 1u;
    check_prefix(packet, n, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_BUDGET);
    packet[6] = 0u;
    /* Duplicate extension, then a duplicate name inside one extension. */
    memcpy(packet + n, packet + 52u, n - 52u);
    set_hello_lengths(packet, n + n - 52u);
    check_prefix(packet, n + n - 52u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_MALFORMED);
    memcpy(packet + n, packet + 58u, n - 58u);
    set_hello_lengths(packet, n + n - 58u);
    write16(packet + 54u, 36u);
    write16(packet + 56u, 34u);
    check_prefix(packet, n + n - 58u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_MALFORMED);
    /* A trailing byte outside a valid ServerNameList cannot be ignored. */
    set_hello_lengths(packet, n + 1u);
    write16(packet + 54u, 20u);
    write16(packet + 56u, 17u);
    check_prefix(packet, n + 1u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_MALFORMED);
    write16(packet + 54u, 19u);
    check_prefix(packet, n + 1u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_MALFORMED);
    /* A full-sized prefix with a complete padding extension is acceptable. */
    memset(packet + n, 0, sizeof(packet) - n);
    write16(packet + n, 21u);
    write16(packet + n + 2u, (uint16_t)(sizeof(packet) - n - 4u));
    set_hello_lengths(packet, sizeof(packet));
    check_prefix(packet, sizeof(packet), FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_NONE);
    set_hello_lengths(packet, 52u);
    check_prefix(packet, 52u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_NO_EVIDENCE);
    set_hello_lengths(packet, 50u);
    check_prefix(packet, 50u, FLOWLOOM_PROTO_TLS, FLOWLOOM_REASON_NO_EVIDENCE);
}

static void test_http_syntax(void)
{
    const char *good[] = {
        "GET / HTTP/1.1\r\nHost: API.GITHUB.COM.:8\r\n\r\n",
        "GET /a:b HTTP/1.1\r\nx-test: ok\r\nhOsT:\tapi.github.com:65535 \r\n\r\n",
        "POST / HTTP/1.1\r\nHost: api.github.com.\r\n\r\nHost: ignored.example\r\n"
    };
    const char *bad[] = {
        "Host: api.github.com..", "Host: api.github.com:99999", "Host: api.github.com:0",
        "Host: api.github.com:", "Host: api.github.com:1234:443", "Host: api.github.com:4a",
        "Host: api.github.com:9999999999999999999999", "Host: -api.github.com",
        "Host: api.github.com\r\nHost : b.example", "Host: api.github.com\r\n host: b.example",
        "Host: api.github.com\r\n\tmore", "Host: api.github.com\r\nX: a\nHost: b.example",
        "Host: api.github.com\r\n: empty", "Host: api.github.com\r\nhOsT: api.github.com"
    };
    char input[FLOWLOOM_MAX_HANDSHAKE];
    for (size_t i = 0; i < sizeof(good) / sizeof(good[0]); ++i)
        check_prefix(good[i], strlen(good[i]), FLOWLOOM_PROTO_NONE, FLOWLOOM_REASON_NONE);
    for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); ++i) {
        int n = snprintf(input, sizeof(input), "GET / HTTP/1.1\r\n%s\r\n\r\n", bad[i]);
        assert(n > 0 && (size_t)n < sizeof(input));
        check_prefix(input, (size_t)n, FLOWLOOM_PROTO_HTTP, FLOWLOOM_REASON_MALFORMED);
    }
    const char no_host[] = "GET / HTTP/1.1\r\n\r\nHost: api.github.com\r\n\r\n";
    check_prefix(no_host, sizeof(no_host) - 1u, FLOWLOOM_PROTO_HTTP, FLOWLOOM_REASON_NO_EVIDENCE);
    memset(input, 'A', sizeof(input));
    check_prefix(input, sizeof(input), FLOWLOOM_PROTO_HTTP, FLOWLOOM_REASON_BUDGET);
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
    test_retransmit_ranges();
    test_tls_and_ech();
    test_tls_lengths();
    test_http_syntax();
    test_http_duplicate_and_endpoint();
    puts("engine tests passed");
    return 0;
}

