/* SPDX-License-Identifier: GPL-2.0-only */
#include "flowloom_signature.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

/* BEP 3 peer wire handshake. Synthetic data only. */
static const uint8_t handshake[] =
    "\023BitTorrent protocol"
    "\0\0\0\0\0\0\0\0"
    "01234567890123456789"
    "-FL0001-012345678901";
_Static_assert(sizeof(handshake) - 1u == 68u, "BEP 3 handshake length");

static struct flowloom_signature_rule bep3(void)
{
    struct flowloom_signature_rule rule = {
        .protocol_id = 1, .rule_id = 101, .protocol = 6,
        .kind = FLOWLOOM_SIGNATURE_PROTOCOL, .port_min = 1,
        .port_max = 65535, .min_length = 68, .constraint_count = 20
    };
    const uint8_t magic[] = "\x13" "BitTorrent protocol";
    for (uint16_t i = 0; i < sizeof(magic) - 1; ++i)
        rule.bytes[i] = (struct flowloom_signature_byte){ i, magic[i], 0xff };
    return rule;
}

static void expect(const struct flowloom_signature_table *table,
                   const void *p, size_t n, int complete, int status)
{
    struct flowloom_signature_result out;
    memset(&out, 0xff, sizeof(out));
    assert(flowloom_signature_match(table, 6, 443, p, n, complete, &out) == status);
    assert(out.status == status);
    if (status != FLOWLOOM_SIGNATURE_IDENTIFIED)
        assert(!out.kind && !out.protocol_id && !out.rule_id && !out.app_id);
}

static void test_bep3(void)
{
    struct flowloom_signature_table table;
    struct flowloom_signature_rule rule = bep3();
    struct flowloom_signature_result out;
    assert(flowloom_signature_init(&table, &rule, 1));
    for (size_t n = 0; n < sizeof(handshake) - 1; ++n) {
        expect(&table, handshake, n, 0, FLOWLOOM_SIGNATURE_MORE);
        expect(&table, handshake, n, 1, FLOWLOOM_SIGNATURE_UNKNOWN);
    }
    uint8_t bad[sizeof(handshake) - 1];
    for (unsigned i = 0; i < 20; ++i) {
        memcpy(bad, handshake, sizeof(bad));
        bad[i] ^= 1;
        expect(&table, bad, sizeof(bad), 1, FLOWLOOM_SIGNATURE_UNKNOWN);
    }
    memcpy(bad, handshake, sizeof(bad));
    bad[25] = 0x10;
    expect(&table, bad, sizeof(bad), 1, FLOWLOOM_SIGNATURE_IDENTIFIED);
    assert(flowloom_signature_match(&table, 6, 6881, handshake, 68, 1, &out)
           == FLOWLOOM_SIGNATURE_IDENTIFIED);
    assert(out.kind == FLOWLOOM_SIGNATURE_PROTOCOL && out.protocol_id == 1);
    assert(out.rule_id == 101 && !out.app_id && out.matching_rules == 1);
    assert(flowloom_signature_match(&table, 17, 6881, handshake, 68, 1, &out)
           == FLOWLOOM_SIGNATURE_INVALID);
    assert(out.status == FLOWLOOM_SIGNATURE_INVALID && !out.protocol_id);
    expect(&table, NULL, 1, 1, FLOWLOOM_SIGNATURE_INVALID);
    expect(&table, handshake, 4097, 1, FLOWLOOM_SIGNATURE_INVALID);
}

static void test_conflicts(void)
{
    struct flowloom_signature_table table;
    struct flowloom_signature_rule rules[] = { bep3(), bep3() };
    struct flowloom_signature_result out;
    rules[1].rule_id = 2;
    rules[1].bytes[0].mask = 0xf0;
    assert(flowloom_signature_init(&table, rules, 2));
    assert(flowloom_signature_match(&table, 6, 443, handshake, 68, 1, &out)
           == FLOWLOOM_SIGNATURE_IDENTIFIED);
    assert(out.rule_id == 2 && out.matching_rules == 2);
    rules[1].kind = FLOWLOOM_SIGNATURE_APPLICATION;
    rules[1].app_id = 1;
    rules[1].protocol_id = 0;
    assert(flowloom_signature_init(&table, rules, 2));
    expect(&table, handshake, 68, 1, FLOWLOOM_SIGNATURE_CONFLICT);
    rules[1].min_length = 69;
    assert(flowloom_signature_init(&table, rules, 2));
    expect(&table, handshake, 68, 0, FLOWLOOM_SIGNATURE_MORE);
    expect(&table, handshake, 68, 1, FLOWLOOM_SIGNATURE_UNKNOWN);
    rules[1].port_min = 444;
    assert(flowloom_signature_init(&table, rules, 2));
    expect(&table, handshake, 68, 1, FLOWLOOM_SIGNATURE_IDENTIFIED);
}

static void test_validation(void)
{
    struct flowloom_signature_table table;
    struct flowloom_signature_rule rules[] = { bep3(), bep3() };
    assert(!flowloom_signature_init(&table, rules, 2));
    assert(!flowloom_signature_init(&table, rules, FLOWLOOM_SIGNATURE_MAX_RULES + 1));
    rules[1].rule_id = 2;
    rules[1].app_id = 42;
    assert(!flowloom_signature_init(&table, rules, 2));
    rules[1].app_id = 0;
    rules[1].protocol = 17;
    assert(!flowloom_signature_init(&table, rules, 2));
    rules[1].protocol = 6;
    rules[1].min_length = 19;
    assert(!flowloom_signature_init(&table, rules, 2));
    rules[1].min_length = 68;
    rules[1].bytes[0].mask = 0;
    assert(!flowloom_signature_init(&table, rules, 2));
    rules[1].bytes[0].mask = 0xff;
    rules[1].bytes[1].offset = 0;
    assert(!flowloom_signature_init(&table, rules, 2));
    expect(&table, handshake, 68, 1, FLOWLOOM_SIGNATURE_INVALID);
}

int main(void)
{
    test_bep3();
    test_conflicts();
    test_validation();
    printf("TCP signature experiments passed, rule size %zu bytes\n",
           sizeof(struct flowloom_signature_rule));
    return 0;
}
