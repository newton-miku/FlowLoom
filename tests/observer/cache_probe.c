// SPDX-License-Identifier: GPL-2.0-only
// Exercise the production delivery cache without libbpf or root privileges.
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "delivery.h"

#ifdef NDEBUG
#error "cache tests require assertions"
#endif

enum { SLOTS = 1024, CAPACITY = 2 * SLOTS };
static struct delivery table[CAPACITY];

static struct delivery *insert(const struct fl_meter *m, unsigned stamp)
{
    struct delivery *d = delivery_slot(table, SLOTS, m);
    assert(d >= table && d < table + CAPACITY);
    assert(!d->seen);
    *d = (struct delivery){ m->cookie, m->born, stamp, 2 * stamp, stamp };
    return d;
}

static void same_bucket(void)
{
    // More entries than a single probe window share their initial bucket.
    // Adjacent linear probing would overwrite a live entry in this fixture.
    enum { N = 128 };
    struct fl_meter keys[N] = {0};
    struct delivery *where[N];
    unsigned count = 0;
    memset(table, 0, sizeof(table));
    for (unsigned i = 1; i < 2000000 && count < N; ++i) {
        struct fl_meter m = {.cookie = (fl_u64)i << 16, .born = 1000000000ull + i};
        if ((delivery_hash(&m) & (CAPACITY - 1)) != 17) continue;
        keys[count] = m;
        where[count] = insert(&m, count + 1);
        ++count;
    }
    assert(count == N);
    for (unsigned i = 0; i < N; ++i) {
        struct delivery *d = delivery_slot(table, SLOTS, &keys[i]);
        assert(d == where[i] && d->cookie == keys[i].cookie && d->born == keys[i].born);
        assert(d->up == i + 1 && d->down == 2 * (i + 1));
    }
}

static void same_probe_chain(void)
{
    // All these pairs have the same cookie XOR birth time, hence the same
    // start AND stride. Ensure exactly 64 distinct slots can be reached.
    enum { N = 64 };
    struct fl_meter keys[N + 1] = {0};
    struct delivery *where[N];
    memset(table, 0, sizeof(table));
    for (unsigned i = 0; i <= N; ++i) {
        keys[i].cookie = (fl_u64)(i + 1) << 16;
        keys[i].born = keys[i].cookie ^ 0x123456789ull;
        assert(delivery_hash(&keys[i]) == delivery_hash(&keys[0]));
        if (i < N) where[i] = insert(&keys[i], i + 2);
    }
    where[23]->seen = 1;
    assert(delivery_slot(table, SLOTS, &keys[N]) == where[23]);
    where[11]->seen = 0;  // Retirement must not hide a later live key.
    assert(delivery_slot(table, SLOTS, &keys[N - 1]) == where[N - 1]);
    assert(insert(&keys[N], N + 2) == where[11]);
    for (unsigned i = 0; i < N; ++i) {
        const struct fl_meter *m = &keys[i == 11 ? N : i];
        struct delivery *d = delivery_slot(table, SLOTS, m);
        assert(d == where[i] && d->cookie == m->cookie && d->born == m->born);
    }
}

static void identity(void)
{
    // Distinct generations with equal start times or equal cookies must
    // remain separate even if their initial probe positions also collide.
    struct fl_meter a = {.cookie = 17, .born = 17};
    struct fl_meter b = a, c = a;
    memset(table, 0, sizeof(table));
    for (unsigned i = 18; i < 2000000; ++i) {
        b.born = c.cookie = i;
        if ((delivery_hash(&b) & (CAPACITY - 1)) == 0) break;
    }
    assert((delivery_hash(&b) & (CAPACITY - 1)) == 0);
    assert(delivery_hash(&b) == delivery_hash(&c));
    struct delivery *first = insert(&a, 1);
    struct delivery *second = insert(&b, 2);
    struct delivery *third = insert(&c, 3);
    assert(delivery_slot(table, SLOTS, &a) == first);
    assert(delivery_slot(table, SLOTS, &b) == second);
    assert(delivery_slot(table, SLOTS, &c) == third);
}

int main(void)
{
    identity();
    same_bucket();
    same_probe_chain();
    puts("delivery cache passed: 128 colliding starts, 64 probes, lookup and reuse");
    return 0;
}
