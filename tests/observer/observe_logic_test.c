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
}

int main(void)
{
    first_fragment_requires_server_ack();
    later_ack_advance_keeps_sample_valid();
    ack_wraps_inside_server_window();
    puts("observer ACK sampling logic passed");
    return 0;
}
