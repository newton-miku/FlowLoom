/* SPDX-License-Identifier: GPL-2.0-only */
#include <assert.h>
#include <stdio.h>
#include "../../observer/abi.h"

static void first_fragment_requires_server_ack(void)
{
    struct fl_meter m = {0};
    m.server_seq = 1001;
    assert(fl_sample_ack_matches(&m, 1001));
    assert(!fl_sample_ack_matches(&m, 1002));
}

static void later_ack_advance_keeps_sample_valid(void)
{
    struct fl_meter m = {0};
    m.server_seq = 1001;
    m.issued = 1;
    assert(fl_sample_ack_matches(&m, 1001));
    assert(fl_sample_ack_matches(&m, 1002));
    assert(fl_sample_ack_matches(&m, 0xffffffffu));
}

int main(void)
{
    first_fragment_requires_server_ack();
    later_ack_advance_keeps_sample_valid();
    puts("observer ACK sampling logic passed");
    return 0;
}
