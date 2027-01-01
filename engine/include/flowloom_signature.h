/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_SIGNATURE_H
#define FLOWLOOM_SIGNATURE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Optional, userspace-only byte signatures.  The observer already keeps a
 * bounded client-to-server TCP prefix.  This matcher never adds work to the
 * forwarding path and deliberately has no packet or DNS state of its own. */
#define FLOWLOOM_SIGNATURE_ABI 1u
#define FLOWLOOM_SIGNATURE_MAX_RULES 128u
#define FLOWLOOM_SIGNATURE_MAX_CONSTRAINTS 24u
#define FLOWLOOM_SIGNATURE_MAX_OFFSET 4095u

enum flowloom_signature_status {
    FLOWLOOM_SIGNATURE_INVALID = -1,
    FLOWLOOM_SIGNATURE_MORE = 0,
    FLOWLOOM_SIGNATURE_IDENTIFIED = 1,
    FLOWLOOM_SIGNATURE_UNKNOWN = 2,
    FLOWLOOM_SIGNATURE_CONFLICT = 3
};

/* A result may be an application label or a protocol hint. Keeping the kind
 * explicit prevents a transport protocol from being displayed as an app. */
enum flowloom_signature_kind {
    FLOWLOOM_SIGNATURE_APPLICATION = 1,
    FLOWLOOM_SIGNATURE_PROTOCOL = 2
};

struct flowloom_signature_byte {
    uint16_t offset;
    uint8_t value;
    uint8_t mask;
};

struct flowloom_signature_rule {
    /* Nonzero for an application rule, zero for a protocol-hint rule. */
    uint32_t app_id;
    /* Stable protocol hint ID when kind is FLOWLOOM_SIGNATURE_PROTOCOL. */
    uint32_t protocol_id;
    uint32_t rule_id;
    uint8_t protocol; /* TCP only. UDP payload is not exported by the ABI. */
    uint8_t kind;
    uint16_t port_min;
    uint16_t port_max;
    uint16_t min_length;
    uint8_t constraint_count;
    struct flowloom_signature_byte bytes[FLOWLOOM_SIGNATURE_MAX_CONSTRAINTS];
};

struct flowloom_signature_result {
    int status;
    uint8_t kind;
    uint32_t app_id;
    uint32_t protocol_id;
    uint32_t rule_id;
    uint16_t matching_rules;
    uint16_t pending_rules;
};

struct flowloom_signature_table {
    const struct flowloom_signature_rule *rules;
    size_t count;
};

/* The table borrows the immutable array. Its storage must outlive all calls
 * to match. Byte offsets must increase strictly and lie below min_length. */
int flowloom_signature_init(struct flowloom_signature_table *table,
                            const struct flowloom_signature_rule *rules,
                            size_t count);

/* Match a captured client prefix against the validated rules.  Set complete
 * to zero while more bytes may still arrive. An unresolved candidate returns
 * MORE, or UNKNOWN at end of sample. Only IDENTIFIED exposes a label. */
int flowloom_signature_match(const struct flowloom_signature_table *table,
                             uint8_t protocol, uint16_t port,
                             const void *data, size_t length, int complete,
                             struct flowloom_signature_result *out);

#ifdef __cplusplus
}
#endif
#endif
