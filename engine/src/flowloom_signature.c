/* SPDX-License-Identifier: GPL-2.0-only */
#include "flowloom_signature.h"

#include <string.h>

static void reset_result(struct flowloom_signature_result *out, int status)
{
    if (!out) return;
    memset(out, 0, sizeof(*out));
    out->status = status;
}

static int valid_label(const struct flowloom_signature_rule *r)
{
    if (r->kind == FLOWLOOM_SIGNATURE_APPLICATION)
        return r->app_id != 0u && r->protocol_id == 0u;
    if (r->kind == FLOWLOOM_SIGNATURE_PROTOCOL)
        return r->app_id == 0u && r->protocol_id != 0u;
    return 0;
}

int flowloom_signature_init(struct flowloom_signature_table *table,
                            const struct flowloom_signature_rule *rules,
                            size_t count)
{
    if (!table) return 0;
    *table = (struct flowloom_signature_table){0};
    if (!rules || !count || count > FLOWLOOM_SIGNATURE_MAX_RULES) return 0;
    for (size_t i = 0; i < count; ++i) {
        const struct flowloom_signature_rule *r = &rules[i];
        /* The observer ABI exports no UDP payload. Do not allow a UDP rule
         * that could be mistaken for a supported but silently untested path. */
        if (!r->rule_id || r->protocol != 6u || !valid_label(r) ||
            !r->port_min || !r->port_max || r->port_min > r->port_max ||
            !r->min_length || r->min_length > FLOWLOOM_SIGNATURE_MAX_OFFSET + 1u ||
            !r->constraint_count ||
            r->constraint_count > FLOWLOOM_SIGNATURE_MAX_CONSTRAINTS) return 0;
        for (size_t j = 0; j < r->constraint_count; ++j) {
            const struct flowloom_signature_byte *b = &r->bytes[j];
            if (b->offset >= r->min_length || !b->mask ||
                (j && r->bytes[j - 1].offset >= b->offset)) return 0;
        }
        for (size_t j = i + 1; j < count; ++j)
            if (rules[j].rule_id == r->rule_id) return 0;
    }
    table->rules = rules;
    table->count = count;
    return 1;
}

static int same_label(const struct flowloom_signature_rule *a,
                      const struct flowloom_signature_rule *b)
{
    return a->kind == b->kind &&
           (a->kind == FLOWLOOM_SIGNATURE_APPLICATION ?
            a->app_id == b->app_id : a->protocol_id == b->protocol_id);
}

static void copy_label(const struct flowloom_signature_rule *r,
                       struct flowloom_signature_result *out)
{
    out->kind = r->kind;
    out->app_id = r->app_id;
    out->protocol_id = r->protocol_id;
    out->rule_id = r->rule_id;
}

int flowloom_signature_match(const struct flowloom_signature_table *table,
                             uint8_t protocol, uint16_t port,
                             const void *data, size_t length, int complete,
                             struct flowloom_signature_result *out)
{
    const uint8_t *bytes = (const uint8_t *)data;
    const struct flowloom_signature_rule *winner = NULL;
    uint16_t matches = 0, pending = 0;

    reset_result(out, FLOWLOOM_SIGNATURE_INVALID);
    if (!table || !table->rules || !table->count || table->count > FLOWLOOM_SIGNATURE_MAX_RULES ||
        !out || (!data && length) ||
        protocol != 6u || !port ||
        length > FLOWLOOM_SIGNATURE_MAX_OFFSET + 1u) return FLOWLOOM_SIGNATURE_INVALID;

    for (size_t i = 0; i < table->count; ++i) {
        const struct flowloom_signature_rule *r = &table->rules[i];
        int hit = 1;
        if (r->protocol != protocol || port < r->port_min || port > r->port_max)
            continue;
        for (size_t j = 0; j < r->constraint_count; ++j) {
            const struct flowloom_signature_byte *b = &r->bytes[j];
            if (b->offset >= length) break;
            if ((bytes[b->offset] & b->mask) != (b->value & b->mask)) {
                hit = 0;
                break;
            }
        }
        if (!hit) continue;
        if (length < r->min_length) {
            ++pending;
            continue;
        }
        ++matches;
        if (!winner) {
            winner = r;
        } else if (!same_label(winner, r)) {
            out->matching_rules = matches;
            out->pending_rules = pending;
            out->status = FLOWLOOM_SIGNATURE_CONFLICT;
            return out->status;
        } else if (r->rule_id < winner->rule_id) {
            winner = r;
        }
    }
    out->matching_rules = matches;
    out->pending_rules = pending;
    if (pending || !winner) {
        out->status = pending && !complete ? FLOWLOOM_SIGNATURE_MORE : FLOWLOOM_SIGNATURE_UNKNOWN;
    } else {
        out->status = FLOWLOOM_SIGNATURE_IDENTIFIED;
        copy_label(winner, out);
    }
    return out->status;
}
