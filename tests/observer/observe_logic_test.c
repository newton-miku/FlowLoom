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

static void dns_transactions(void)
{
    struct fl_dns_counts c = {0};
    struct fl_dns_slot a = {0}, b = {0};
    assert(fl_dns_kind(0, 0x0100, 1, 30) == FL_DNS_QUERY);
    assert(fl_dns_kind(1, 0x8183, 1, 30) == FL_DNS_REPLY);
    assert(fl_dns_kind(1, 0x0100, 1, 30) == FL_DNS_SKIP);
    assert(fl_dns_kind(1, 0x8380, 1, 30) == FL_DNS_SKIP);
    assert(fl_dns_kind(0, 0x0100, 1, 11) == FL_DNS_BAD);
    assert(fl_dns_kind(0, 0x0103, 1, 30) == FL_DNS_BAD);
    assert(fl_dns_kind(0, 0x0130, 1, 30) == FL_DNS_QUERY);
    assert(fl_dns_kind(0, 0x0100, 2, 30) == FL_DNS_SKIP);
    assert(fl_dns_kind(0, 0x1100, 1, 30) == FL_DNS_SKIP);
    assert(fl_dns_kind(0, 0x0100, 1, 16) == FL_DNS_BAD);
    assert(fl_dns_kind(0, 0x0140, 1, 30) == FL_DNS_BAD);
    fl_dns_observe(&c, &a, 1, FL_DNS_QUERY, 0);
    fl_dns_observe(&c, &b, 2, FL_DNS_QUERY, 0);
    fl_dns_observe(&c, &a, 3, FL_DNS_REPLY, 1);
    fl_dns_observe(&c, &a, 4, FL_DNS_REPLY, 0);
    fl_dns_observe(&c, &a, 5, FL_DNS_REPLY, 0);
    fl_dns_observe(&c, &b, 1, FL_DNS_REPLY, 0);
    assert(c.matched == 1 && c.unmatched == 3 && c.responses == 4);
    assert(!fl_dns_expired(&b, FL_DNS_NS + 1));
    assert(fl_dns_expired(&b, FL_DNS_NS + 2));
    fl_dns_observe(&c, &b, FL_DNS_NS + 2, FL_DNS_REPLY, 0);
    assert(c.timeout == 1 && c.unmatched == 4);
    fl_dns_observe(&c, &a, 6, FL_DNS_QUERY, 0);
    fl_dns_observe(&c, &a, 7, FL_DNS_REPLY, 0);
    assert(c.ambiguous == 1 && c.matched == 1);
    fl_dns_observe(&c, &a, FL_DNS_NS + 6, FL_DNS_QUERY, 0xffff);
    fl_dns_observe(&c, &a, FL_DNS_NS + 7, FL_DNS_QUERY, 8);
    fl_dns_observe(&c, &a, FL_DNS_NS + 8, FL_DNS_REPLY, 8);
    assert(c.ambiguous == 3 && c.requests == 5 && c.matched == 1);
    fl_dns_observe(&c, 0, 9, FL_DNS_REPLY, 8);
    fl_dns_observe(&c, 0, 9, FL_DNS_SKIP, 8);
    fl_dns_observe(&c, 0, 9, FL_DNS_BAD, 8);
    assert(c.unmatched == 7 && c.filtered == 1 && c.malformed == 1);
    assert(c.responses == c.matched + c.unmatched);
    assert(c.requests == c.matched + c.timeout + c.ambiguous);
}

static void stun_fixed_headers(void)
{
    /* The observer deliberately inspects only the fixed 20-byte STUN header.
     * It must reject replies, indications, bad alignment, bad cookies and
     * UDP payload lengths that do not cover the advertised message. */
    assert(fl_stun_request(0x0001, 0, 0x2112a442u, FL_STUN_HEADER) == FL_STUN_BINDING);
    assert(fl_stun_request(0x0101, 0, 0x2112a442u, FL_STUN_HEADER) == FL_STUN_NONE);
    assert(fl_stun_request(0x0011, 0, 0x2112a442u, FL_STUN_HEADER) == FL_STUN_NONE);
    assert(fl_stun_request(0x0001, 2, 0x2112a442u, FL_STUN_HEADER + 2) == FL_STUN_NONE);
    assert(fl_stun_request(0x0001, 0, 0x2112a443u, FL_STUN_HEADER) == FL_STUN_NONE);
    assert(fl_stun_request(0x0001, 4, 0x2112a442u, FL_STUN_HEADER) == FL_STUN_NONE);

    /* TURN method codes are classified as control evidence only when the
     * fixed header advertises enough room for their mandatory attributes.
     * No attribute bytes are copied or parsed by the BPF program. */
    assert(fl_stun_request(0x0003, 8, 0x2112a442u, 28) == FL_TURN_CONTROL);
    assert(fl_stun_request(0x0003, 4, 0x2112a442u, 24) == FL_STUN_NONE);
    assert(fl_stun_request(0x0004, 0, 0x2112a442u, 20) == FL_TURN_CONTROL);
    assert(fl_stun_request(0x0008, 12, 0x2112a442u, 32) == FL_TURN_CONTROL);
    assert(fl_stun_request(0x0008, 8, 0x2112a442u, 28) == FL_STUN_NONE);
    assert(fl_stun_request(0x0009, 20, 0x2112a442u, 40) == FL_TURN_CONTROL);
    assert(fl_stun_request(0x0009, 16, 0x2112a442u, 36) == FL_STUN_NONE);
    assert(fl_stun_request(0x0010, 20, 0x2112a442u, 40) == FL_STUN_NONE);
}

int main(void)
{
    dns_transactions();
    stun_fixed_headers();
    deadlines_and_grace();
    first_sample_fixes_deadline();
    first_fragment_requires_server_ack();
    later_ack_advance_keeps_sample_valid();
    ack_wraps_inside_server_window();
    prefix_limits_and_reordering();
    puts("observer deadlines, ACK and prefix sampling logic passed");
    return 0;
}
