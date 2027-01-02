/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_TRACE_ROW_H
#define FLOWLOOM_TRACE_ROW_H

/* Both decoders emit bounded, sanitized text. Never store packet bytes. */
struct trace_row {
    struct fl_key key;
    u64 last, order;
    char protocol[24], host[FLOWLOOM_MAX_HOST + 1u], summary[96], detail[600];
    unsigned char truncated, redacted;
};
#endif
