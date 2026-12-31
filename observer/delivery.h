/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_DELIVERY_H
#define FLOWLOOM_DELIVERY_H

#include "abi.h"

#define FL_DELIVERY_PROBES 64u

/* Cookies are unique within one loader lifetime (per-CPU serial and CPU ID).
 * A table entry records only the last successfully delivered counters. */
struct delivery { fl_u64 cookie, born, up, down, seen; };

static inline fl_u64 delivery_hash(const struct fl_meter *m)
{
    fl_u64 h = m->cookie ^ m->born;
    h ^= h >> 33;
    h *= 0xff51afd7ed558ccdull;
    return h ^ (h >> 33);
}

/* The delivery table has twice the kernel profile's power-of-two slot count.
 * An odd stride visits each bucket once per full cycle, spreading entries
 * across the table even when many generations have the same initial bucket.
 * Retired entries keep their generation and have seen == 0, so lookups may
 * pass through them to find later keys without breaking probe chains. */
static inline struct delivery *delivery_slot(struct delivery *sent, unsigned slots,
                                             const struct fl_meter *m)
{
    unsigned mask = slots * 2u - 1u;
    fl_u64 h = delivery_hash(m);
    unsigned stride = ((unsigned)(h >> 17) | 1u) & mask;
    struct delivery *old = &sent[(unsigned)h & mask];
    for (unsigned i = 0; i < FL_DELIVERY_PROBES; ++i) {
        struct delivery *d = &sent[((unsigned)h + i * stride) & mask];
        if (d->cookie == m->cookie && d->born == m->born) return d;
        if (d->seen < old->seen) old = d;
        if (!d->cookie) break;
    }
    return old;
}

#endif
