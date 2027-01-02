/* SPDX-License-Identifier: GPL-2.0-only */
/* Exercise the real in-memory indexing and clock logic without moving the
 * host clock or collecting traffic. This translation unit is test-only. */
#ifdef NDEBUG
#undef NDEBUG
#endif
#define main history_daemon_entry
#include "../flowloomd.c"
#undef main
#include <assert.h>

static void check_time(struct history *h, u64 midnight)
{
    struct page_query q = {0};
    assert(history_bounds(&q, "today", midnight-1));
    assert(q.since == midnight-86400 && q.until == midnight);
    memset(&q, 0, sizeof(q));
    assert(history_bounds(&q, "today", midnight));
    assert(q.since == midnight && q.until == midnight+3600);

    struct flow f = {.device = 1, .service = 1};
    h->begin = h->wall = midnight-3601;
    history_record(h, &f, midnight-3601, 1, 10, 20);
    history_record(h, &f, midnight-3600, 0, 2, 3);
    history_record(h, &f, midnight-1, 0, 4, 5);
    history_record(h, &f, midnight, 0, 6, 7);
    assert(h->used == 3);
    assert(h->keys[0].bytes.flows == 1 && h->keys[0].first == 3599);
    assert(h->keys[1].bytes.flows == 0 && h->keys[1].first == 0 && h->keys[1].last == 3599);
    assert(h->keys[1].bytes.up == 6 && h->keys[1].bytes.down == 8);
    assert(h->keys[2].bytes.up == 6 && h->keys[2].bytes.down == 7);
    history_tick(h, midnight+(HOUR_BUCKETS-2u)*3600u);
    assert(h->used == 2 && h->begin == midnight-3600);
    history_tick(h, midnight+(HOUR_BUCKETS-1u)*3600u);
    assert(h->used == 1 && h->begin == midnight);
    history_tick(h, midnight+HOUR_BUCKETS*3600u);
    assert(!h->used && !h->lost && !h->reset);
    history_record(h, &f, h->wall+2, 1, 2, 3);
    history_tick(h, h->wall-1);
    assert(!h->used && h->reset == 1 && h->begin == h->wall);
    history_record(h, &f, h->wall, 1, 22, 23);
    assert(h->used == 1 && h->keys[(h->next-1u) & (h->capacity-1)].bytes.up == 22);
    history_tick(h, h->wall+MAX_DETAIL);
    assert(!h->used && h->reset == 2);
}

static void check_pressure(struct state *s, u64 midnight)
{
    struct history *h = s->history;
    h->begin = h->wall = midnight - 3600u;
    struct flow f = {.device = 1};
    for (unsigned i = 1; i <= 2; ++i) {
        f.device = i;
        for (unsigned j = 0; j < HISTORY_MIN/2u; ++j) {
            f.service = j;
            history_record(h, &f, h->wall, 1, 1, 2);
        }
    }
    assert(h->used == HISTORY_MIN && !h->lost);
    ++f.device;
    history_record(h, &f, h->wall, 1, 3, 4);
    assert(h->used == HISTORY_MIN && h->lost == 1);
    --f.device;
    history_record(h, &f, h->wall, 0, 4, 5);
    assert(h->keys[HISTORY_MIN-1u].bytes.up == 5 && h->lost == 1);
    history_record(h, &f, midnight, 1, 4, 5);
    assert(h->used == 1 && h->lost == HISTORY_MIN + 1u);
    assert(h->windows[midnight/3600u % HOUR_BUCKETS].lost == 0);
    assert(h->keys[0].bytes.up == 4 && h->keys[0].bytes.down == 5);

    /* Eviction makes the affected period partial, not every later period. */
    struct history_query *a = calloc(1, sizeof(*a) + 257u*sizeof(*a->services));
    assert(a);
    struct page_query q = { .since = midnight-3600u, .until = midnight+3600u };
    for (unsigned i = 0; i < 2; ++i) {
        char buf[2048] = {0};
        FILE *out = fmemopen(buf, sizeof(buf), "w");
        assert(out && history_totals(out, a, &q, s) && !fclose(out));
        assert(strstr(buf, i ? "\"partial\":false" : "\"partial\":true"));
        q.since += 3600u;
    }
    free(a);
    history_tick(h, midnight+(HOUR_BUCKETS-1u)*3600u);
    assert(!h->lost && h->used == 1);
}

int main(void)
{
    const u64 midnight = 1798819200u; /* 2027-01-02 00:00:00 UTC+8 */
    assert(!setenv("TZ", "CST-8", 1));
    tzset();
    struct state *s = calloc(1, sizeof(*s));
    assert(s);
    s->detail_capacity = LEGACY_ROWS;
    history_start(s, l0_plan(64*1024, 7*1024, 1));
    assert(!s->history);
    struct l0_info small = l0_plan(64*1024, 12*1024, 1);
    history_start(s, small);
    assert(s->history && s->history->capacity == HISTORY_MIN);
    assert(s->history->visit_capacity == 128);
    check_time(s->history, midnight);
    history_clear(s);
    history_start(s, small);
    check_pressure(s, midnight);
    history_clear(s);
    assert(history_plan(l0_plan(1024*1024, 512*1024, 1)) == HISTORY_MAX);
    free(s);
    puts("CST-8 midnight, clock rollback, sparse rollover, minimum tier and partial history passed");
    return 0;
}
