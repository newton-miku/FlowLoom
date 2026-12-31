/* SPDX-License-Identifier: GPL-2.0-only */
#include <assert.h>
#include <stdio.h>
#include "../../observer/abi.h"

static void deadlines_and_grace(void)
{
    const fl_u64 start = 9000000000ull, ms = 1000000ull;
    struct fl_meter m = {.cookie=1, .born=start, .flags=FL_SAMPLE};
    assert(!fl_sample_open(&m, start - 1));
    assert(!fl_final_due(&m, start - 1));
    assert(fl_sample_open(&m, start + 3000 * ms - 1));
    assert(!fl_sample_open(&m, start + 3000 * ms));
    assert(!fl_final_due(&m, start + 3100 * ms - 1));
    assert(fl_final_due(&m, start + 3100 * ms));
    m.flags |= FL_ACKED;
    assert(fl_sample_open(&m, start + 2999 * ms));
    assert(!fl_final_due(&m, start + 1100 * ms));
    const unsigned terminal[] = {0, FL_MIDSTREAM, FL_LIMIT, FL_SAMPLE | FL_NO_COPY,
        FL_SAMPLE | FL_CLOSED, FL_SAMPLE | FL_LOST, FL_SAMPLE | FL_EXHAUSTED};
    for (unsigned i = 0; i < sizeof(terminal) / sizeof(terminal[0]); ++i) {
        m.flags = (fl_u8)terminal[i];
        assert(!fl_sample_open(&m, start));
        assert(!fl_final_due(&m, start + 1100 * ms - 1));
        assert(fl_final_due(&m, start + 1100 * ms));
    }
    m.cookie = 0;
    assert(!fl_final_due(&m, start + 4000 * ms));
}

static void first_sample_fixes_deadline(void)
{
    const fl_u64 start = 5000000000ull, ms = 1000000ull;
    const struct { fl_u64 first, end; } cases[] = {
        {0, 1000 * ms}, {250 * ms, 1000 * ms}, {250 * ms + 1, 1000 * ms + 1},
        {1000 * ms - 1, 1750 * ms - 1}, {1000 * ms, 1750 * ms},
        {1400 * ms, 2150 * ms}, {2900 * ms, 3000 * ms}, {3000 * ms - 1, 3000 * ms}
    };
    for (unsigned i = 0; i < sizeof(cases) / sizeof(cases[0]); ++i) {
        struct fl_meter m = {.cookie=1, .born=start, .flags=FL_SAMPLE | FL_ACKED};
        struct fl_health h = {0};
        fl_u64 first = start + cases[i].first, last = start + cases[i].end;
        assert(fl_sample_open(&m, first));
        assert(fl_reserve_prefix(&m, &h, 0, 8, 100) == 8);
        fl_set_sample_end(&m, first);
        assert(fl_cutoff_ns(&m) == cases[i].end);
        assert(fl_sample_open(&m, last - 1));
        assert(fl_reserve_prefix(&m, &h, 0, 8, 100) == 8);
        fl_set_sample_end(&m, last - 1);
        assert(!fl_sample_open(&m, last));
        m.last = last + 1;
        m.flags |= FL_CLOSED;
        assert(!fl_final_due(&m, last + 100 * ms - 1));
        assert(fl_final_due(&m, last + 100 * ms));
    }
}

static void first_fragment_requires_server_ack(void)
{
    struct fl_meter m = {0};
    m.server_seq = 1001;
    assert(fl_sample_ack_matches(&m, 1001));
    assert(!fl_sample_ack_matches(&m, 0));
    assert(!fl_sample_ack_matches(&m, 1000));
    assert(!fl_sample_ack_matches(&m, 1002));
}

static void later_ack_advance_keeps_sample_valid(void)
{
    struct fl_meter m = {0};
    m.server_seq = 1001;
    m.server_end = 1002;
    m.issued = 1;
    assert(fl_sample_ack_matches(&m, 1001));
    assert(fl_sample_ack_matches(&m, 1002));
    assert(!fl_sample_ack_matches(&m, 1000));
    assert(!fl_sample_ack_matches(&m, 1003));
    assert(!fl_sample_ack_matches(&m, 0xffffffffu));
}

static void ack_wraps_inside_server_window(void)
{
    struct fl_meter m = {0};
    m.server_seq = 0xfffffff0u;
    m.server_end = 0x00000010u;
    m.issued = 1;
    assert(fl_sample_ack_matches(&m, 0xfffffff0u));
    assert(fl_sample_ack_matches(&m, 0xffffffffu));
    assert(fl_sample_ack_matches(&m, 0x00000000u));
    assert(fl_sample_ack_matches(&m, 0x00000010u));
    assert(!fl_sample_ack_matches(&m, 0xffffef00u));
    assert(!fl_sample_ack_matches(&m, 0x00000011u));
    m.server_end = m.server_seq + 0x80000000u;
    assert(!fl_sample_ack_matches(&m, m.server_seq));
}

static void prefix_limits_and_reordering(void)
{
    struct fl_meter m = {0};
    struct fl_health h = {0};
    /* A late prefix can both fill a gap and disagree with a previous tail. */
    assert(fl_reserve_prefix(&m, &h, 1024, 4096, 8192) == 3072);
    assert(fl_reserve_prefix(&m, &h, 0, 2048, 8192) == 2048);
    assert(fl_reserve_prefix(&m, &h, 4096, 1, 8192) == 0);
    assert(!m.flags && m.issued == 2 && h.bytes == 5120);
    assert(fl_reserve_prefix(&m, &h, 0, 1, 5120) == 0);
    assert(m.flags == FL_EXHAUSTED && h.limited == 1 && m.issued == 2);
    m = (struct fl_meter){0};
    h = (struct fl_health){0};
    assert(fl_reserve_prefix(&m, &h, 0, 4096, 32768) == 4096);
    assert(fl_reserve_prefix(&m, &h, 0, 4096, 32768) == 4096);
    assert(!m.flags && m.issued == 2 && m.copied == FL_COPY_LIMIT);
    assert(!fl_reserve_prefix(&m, &h, 0, 1, 32768));
    assert(m.flags == FL_EXHAUSTED && h.bytes == FL_COPY_LIMIT);
    m = (struct fl_meter){0};
    for (unsigned i = 0; i < FL_FRAGMENTS; ++i)
        assert(fl_reserve_prefix(&m, &h, i, 1, 32768) == 1);
    assert(!fl_reserve_prefix(&m, &h, 0, 1, 32768));
    assert(m.flags == FL_EXHAUSTED && m.issued == FL_FRAGMENTS);
}

int main(void)
{
    deadlines_and_grace();
    first_sample_fixes_deadline();
    first_fragment_requires_server_ack();
    later_ack_advance_keeps_sample_valid();
    ack_wraps_inside_server_window();
    prefix_limits_and_reordering();
    puts("observer deadlines, ACK and prefix sampling logic passed");
    return 0;
}
