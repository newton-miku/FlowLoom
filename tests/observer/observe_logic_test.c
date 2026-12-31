/* SPDX-License-Identifier: GPL-2.0-only */
#include <assert.h>
#include <stdio.h>
#include "../../observer/abi.h"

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
    first_fragment_requires_server_ack();
    later_ack_advance_keeps_sample_valid();
    ack_wraps_inside_server_window();
    prefix_limits_and_reordering();
    puts("observer ACK and prefix sampling logic passed");
    return 0;
}
