/* SPDX-License-Identifier: GPL-2.0-only */
/* Sparse counters for the current detail lease. The device table is
 * append-only and a hot reload requires identical catalogue order. Thus
 * both indices remain valid for the lifetime of a row. */
#ifndef FLOWLOOM_HISTORY_H
#define FLOWLOOM_HISTORY_H

#define HISTORY_MAX 16384u
#define HISTORY_MIN 512u
#define VISIT_LIMIT 32u
#define VISIT_TEXT 32u /* pooled bytes per slot, not a hostname length cap */

struct history_key {
    struct tally bytes;
    uint16_t device, service, first, last; /* seconds within the UTC hour */
};
struct history_window {
    u64 lost;
    unsigned start, count;
};
struct visit {
    u64 stamp;
    unsigned char remote[16];
    uint32_t offset;
    uint16_t device, service, sport, port, length;
    unsigned char http;
};
struct history {
    struct history_window windows[HOUR_BUCKETS];
    struct history_key *keys;
    uint16_t *index;
    struct visit *visits;
    char *names;
    u64 *started;
    u64 begin, wall, lost, visit_high, visit_evicted, visit_missed;
    u64 detail_end, restore_min, restored;
    unsigned capacity, used, next, visit_capacity, visit_count, pool, offset, bytes;
    unsigned detail_capacity, reset;
};
_Static_assert(sizeof(struct history_key) == 32 && sizeof(struct visit) <= 40 &&
               HISTORY_MAX <= UINT16_MAX && FLOWLOOM_MAX_HOST < HISTORY_MIN / 4u * VISIT_TEXT,
               "history sizing");

static unsigned history_plan(struct l0_info info)
{
    if (info.critical) return 0;
    if (info.total_kib >= 768u*1024u && info.available_kib >= 192u*1024u) return 16384;
    if (info.total_kib >= 384u*1024u && info.available_kib >= 96u*1024u) return 8192;
    if (info.total_kib >= 192u*1024u && info.available_kib >= 48u*1024u) return 4096;
    if (info.available_kib >= 24u*1024u) return 2048;
    return HISTORY_MIN;
}

static void history_clear(struct state *s)
{
    struct history *h = s->history;
    if (!h) return;
    if (h->keys) wipe(h->keys, sizeof(*h->keys) * h->capacity);
    if (h->index) wipe(h->index, sizeof(*h->index) * h->capacity * 2u);
    if (h->started) wipe(h->started, sizeof(*h->started) * h->detail_capacity);
    if (h->visits) wipe(h->visits, sizeof(*h->visits) * h->visit_capacity);
    if (h->names) wipe(h->names, h->pool);
    free(h->keys);
    free(h->index);
    free(h->started);
    free(h->visits);
    free(h->names);
    wipe(h, sizeof(*h));
    free(h);
    s->history = NULL;
}

static void history_start(struct state *s, struct l0_info info)
{
    for (unsigned n = history_plan(info); n >= HISTORY_MIN; n /= 2u) {
        struct history *h = s->history = calloc(1, sizeof(*h));
        if (!h) return;
        h->capacity = n;
        h->visit_capacity = n / 4u;
        h->pool = h->visit_capacity * VISIT_TEXT;
        h->detail_capacity = s->detail_capacity;
        h->keys = calloc(n, sizeof(*h->keys));
        h->index = calloc(2u*n, sizeof(*h->index));
        h->started = calloc(h->detail_capacity, sizeof(*h->started));
        h->visits = calloc(h->visit_capacity, sizeof(*h->visits));
        h->names = calloc(1, h->pool);
        if (h->keys && h->index && h->started && h->visits && h->names) {
            time_t now = time(NULL);
            if (now > 0) h->wall = h->begin = (u64)now;
            return;
        }
        history_clear(s);
    }
}

static struct visit *history_visit(struct history *h, u64 seq)
{ return &h->visits[(unsigned)(seq-1u) & (h->visit_capacity-1u)]; }

static void visit_discard(struct history *h, int evicted)
{
    struct visit *v = history_visit(h, h->visit_high-h->visit_count+1);
    unsigned n = h->pool - v->offset;
    if (n > v->length) n = v->length;
    wipe(h->names + v->offset, n);
    wipe(h->names, v->length - n);
    h->bytes -= v->length;
    wipe(v, sizeof(*v));
    --h->visit_count;
    if (evicted) h->visit_evicted = add(h->visit_evicted, 1);
}

/* Only final, validated evidence from this very connection can enter
 * the visit ring. No inheritance across IPs, DNS lookups or restores. */
static void visit_record(struct history *h, const struct flow *f, const struct detail *d, u64 stamp)
{
    const struct fl_result *r = &d->result;
    int http = !strcmp(r->evidence, "http_host");
    if (f->key.proto != 6 || (!http && strcmp(r->evidence, "tls_sni")) ||
        !r->host[0] || (strcmp(r->reason, "none") && strcmp(r->reason, "no_rule"))) return;
    if (!f->device) { h->visit_missed = add(h->visit_missed, 1); return; }
    unsigned size = (unsigned)strlen(r->host);
    while (h->visit_count >= h->visit_capacity || h->bytes + size > h->pool)
        visit_discard(h, 1);
    struct visit *v = history_visit(h, ++h->visit_high);
    v->stamp = stamp;
    v->device = (uint16_t)f->device;
    v->service = (uint16_t)f->service;
    v->sport = f->key.sport;
    v->port = f->key.port;
    v->http = (unsigned char)http;
    memcpy(v->remote, f->key.remote, sizeof(v->remote));
    v->length = (uint16_t)size;
    v->offset = h->offset;
    unsigned n = h->pool - h->offset;
    if (n > size) n = size;
    memcpy(h->names + h->offset, r->host, n);
    memcpy(h->names, r->host + n, size - n);
    h->offset = (h->offset + size) & (h->pool - 1u);
    h->bytes += size;
    ++h->visit_count;
}

static void history_drop(struct history *h, struct history_window *w, int evicted)
{
    if (w->count) {
        unsigned n = h->capacity - w->start;
        if (n > w->count) n = w->count;
        wipe(h->keys + w->start, n * sizeof(*h->keys));
        wipe(h->keys, (w->count-n) * sizeof(*h->keys));
        h->used -= w->count;
    }
    if (evicted) {
        h->lost = add(h->lost, w->count);
        w->lost = add(w->lost, w->count);
    } else {
        h->lost -= w->lost;
        w->lost = 0;
    }
    w->start = w->count = 0;
}

/* Only the current hour can receive new deltas. Keep one open-addressed
 * index for it. Previous hours are consecutive slices of the key ring. */
static void history_tick(struct history *h, u64 now)
{
    if (!h || now == h->wall) return;
    u64 hour = now / 3600u, previous = h->wall / 3600u;
    if (!now || now < h->wall || hour - previous >= HOUR_BUCKETS) {
        if (h->wall || !now) {
            for (unsigned i = 0; i < HOUR_BUCKETS; ++i)
                history_drop(h, &h->windows[i], 0);
            while (h->visit_count) visit_discard(h, 0);
            h->visit_evicted = h->visit_missed = 0;
            h->detail_end = h->restored = h->restore_min = 0;
            wipe(h->started, sizeof(*h->started) * h->detail_capacity);
            ++h->reset;
        }
        h->begin = now;
    } else {
        for (u64 i = previous+1; i <= hour; ++i)
            history_drop(h, &h->windows[i % HOUR_BUCKETS], 0);
    }
    if (hour != previous || now < h->wall)
        memset(h->index, 0, 2u * h->capacity * sizeof(*h->index));
    if (hour >= HOUR_BUCKETS) {
        u64 cutoff = (hour + 1u - HOUR_BUCKETS) * 3600u;
        if (h->begin < cutoff) h->begin = cutoff;
        while (h->visit_count && history_visit(h, h->visit_high-h->visit_count+1)->stamp < cutoff)
            visit_discard(h, 0);
    }
    h->wall = now;
}

static struct history_key *history_lookup(struct history *h, struct history_window *w,
                                          unsigned device, unsigned service, unsigned at)
{
    /* Multiplicative mixing, bounded probing and full pair comparison. */
    unsigned key = (device << 16) | service;
    key ^= key >> 16;
    key *= 0x7feb352du;
    key ^= key >> 15;
    key *= 0x846ca68bu;
    key ^= key >> 16;
    for (unsigned i = 0; i < 64u; ++i) {
        uint16_t *slot = &h->index[(key+i) & (2u*h->capacity-1u)];
        if (*slot) {
            struct history_key *k = &h->keys[*slot-1u];
            if (k->device == device && k->service == service) return k;
            continue;
        }
        if (h->used == h->capacity) {
            /* Make room for this hour by evicting the oldest complete
             * hour. A full current hour still accepts deltas to known keys. */
            if (w->count == h->capacity) return NULL;
            u64 hour = h->wall / 3600u;
            for (unsigned j = 1; j < HOUR_BUCKETS; ++j) {
                struct history_window *old = &h->windows[(hour+j) % HOUR_BUCKETS];
                if (old->count) { history_drop(h, old, 1); break; }
            }
        }
        if (!w->count) w->start = h->next;
        struct history_key *k = &h->keys[h->next];
        *slot = (uint16_t)(h->next+1u);
        h->next = (h->next+1u) & (h->capacity-1u);
        ++w->count;
        ++h->used;
        k->device = (uint16_t)device;
        k->service = (uint16_t)service;
        k->first = (uint16_t)at;
        return k;
    }
    return NULL;
}

static void history_record(struct history *h, const struct flow *f, u64 stamp,
                           int first, u64 up, u64 down)
{
    if (!h || (!first && !up && !down)) return;
    history_tick(h, stamp);
    if (!stamp) return;
    struct history_window *w = &h->windows[stamp / 3600u % HOUR_BUCKETS];
    unsigned at = (unsigned)(stamp % 3600u);
    struct history_key *k = f->device ? history_lookup(h, w, f->device, f->service, at) : NULL;
    if (!k) {
        w->lost = add(w->lost, 1);
        h->lost = add(h->lost, 1);
        return;
    }
    k->last = (uint16_t)at;
    if (first) k->bytes.flows = add(k->bytes.flows, 1);
    k->bytes.up = add(k->bytes.up, up);
    k->bytes.down = add(k->bytes.down, down);
}

static void history_status(FILE *out, const struct state *s)
{
    const struct history *h = s->history;
    fprintf(out, "\"history\":{\"enabled\":%s,\"capacity\":%u,\"used\":%u,\"partial\":%s,"
                 "\"visit_capacity\":%u,\"visit_used\":%u,\"visit_evicted\":%llu},",
            BOOL(h), h ? h->capacity : 0, h ? h->used : 0,
            BOOL(h ? h->lost || h->reset : s->rows != NULL), h ? h->visit_capacity : 0,
            h ? h->visit_count : 0, h ? h->visit_evicted : 0);
}
#endif
