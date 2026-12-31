/* SPDX-License-Identifier: GPL-2.0-only */
/* Synthetic stream assembly tests. No sockets or packet capture. */
#include "flowloom_engine.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <time.h>

static const char request[] = "GET / HTTP/1.1\r\nHost: api.github.com\r\n\r\n";
static uint8_t input[FLOWLOOM_MAX_HANDSHAKE];

static void check_bitmap(const struct flowloom_engine *e, const uint8_t *present, unsigned end)
{
    assert(e->max_end == end);
    for (unsigned i = 0; i < sizeof(input); ++i) {
        int seen = (e->present[i / 8] >> (i % 8)) & 1;
        assert(seen == present[i]);
        if (seen) assert(e->bytes[i] == input[i]);
    }
}

static void part(struct flowloom_engine *e, uint8_t *present, unsigned *end,
                 unsigned start, unsigned len)
{
    assert(start < sizeof(input) && len <= sizeof(input) - start);
    assert(flowloom_engine_feed(e, start, input + start, len, 0) == FLOWLOOM_PENDING);
    memset(present + start, 1, len);
    if (len && start + len > *end) *end = start + len;
    check_bitmap(e, present, *end);
}

static void boundaries(void)
{
    for (unsigned start = 0; start < 16; ++start) {
        for (unsigned len = 0; len < 25; ++len) {
            struct flowloom_engine e;
            struct flowloom_result r;
            uint8_t seen[sizeof(input)] = {0};
            unsigned end = 0;
            flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_HTTP, 80);
            part(&e, seen, &end, start, len);
            part(&e, seen, &end, 0, start);
            part(&e, seen, &end, start + len, 48);
            part(&e, seen, &end, 1, 40);
            part(&e, seen, &end, sizeof(input) - 1, 1);
            assert(flowloom_engine_result(&e, &r) == FLOWLOOM_PENDING);
            assert(!r.host[0] && r.reason == FLOWLOOM_REASON_TRUNCATED);
            part(&e, seen, &end, start + len + 48, sizeof(input) - (start + len + 48));
            assert(flowloom_engine_result(&e, &r) == FLOWLOOM_IDENTIFIED);
            assert(!strcmp(r.host, "api.github.com"));
            unsigned at = len ? start + len - 1 : sizeof(input) - 1;
            uint8_t other = input[at] ^ 1u;
            assert(flowloom_engine_feed(&e, at, &other, 1, 0) == FLOWLOOM_CONFLICT);
            assert(flowloom_engine_finish(&e, &r) == FLOWLOOM_CONFLICT);
            assert(!r.host[0] && !r.learnable);
        }
    }
}

static void benchmark(unsigned bytes, unsigned fragments)
{
    const unsigned trials = 200000;
    unsigned matches = 0;
    clock_t begin = clock();
    for (unsigned i = 0; i < trials; ++i) {
        struct flowloom_engine e;
        struct flowloom_result r;
        flowloom_engine_init(&e, NULL, FLOWLOOM_PROTO_HTTP, 80);
        for (unsigned j = 0; j < fragments; ++j) {
            unsigned start = bytes * j / fragments;
            unsigned end = bytes * (j + 1) / fragments;
            flowloom_engine_feed(&e, start, input + start, end - start, 0);
        }
        matches += flowloom_engine_finish(&e, &r) == FLOWLOOM_IDENTIFIED;
    }
    double elapsed = (double)(clock() - begin) / CLOCKS_PER_SEC;
    assert(matches == trials);
    printf("%u bytes in %u fragment(s), %u calls, %.0f ns per prefix\n",
           bytes, fragments, trials, elapsed * 1e9 / trials);
}

int main(int argc, char **argv)
{
    for (unsigned i = 0; i < sizeof(input); ++i) input[i] = (uint8_t)(i * 73u + 19u);
    memcpy(input, request, sizeof(request) - 1);
    boundaries();
    puts("prefix coverage, holes and overlaps passed");
    if (argc == 2 && !strcmp(argv[1], "--bench")) {
        benchmark(80, 1);
        benchmark(512, 1);
        benchmark(1536, 2);
        benchmark(4096, 3);
    }
    return 0;
}
