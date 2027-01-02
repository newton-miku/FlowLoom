/* SPDX-License-Identifier: GPL-2.0-only */
/* Linux owner-only detail socket. No snapshots, per-query files or L0 scans. */
#ifndef FLOWLOOM_HISTORY_QUERY_H
#define FLOWLOOM_HISTORY_QUERY_H

#define HISTORY_MEMORY "{\"ok\":false,\"error\":\"memory\"}\n"
#define HISTORY_SERVICES 128u
#define HISTORY_CLIENTS 15u

struct history_sum {
    struct tally bytes;
    u64 first, last;
    unsigned id;
    int selected;
};
struct history_query {
    const char *period, *scope, *ids, *clients, *cursor;
    u64 covered_from, covered_until, oldest;
    unsigned gap;
    struct history_sum devices[MAX_DEVICES], services[];
};

static int history_bounds(struct page_query *q, const char *period, u64 now)
{
    u64 end = (now / 3600u + 1u) * 3600u;
    if (!strcmp(period, "hours"))
        return q->since && !(q->since % 3600u) && !(q->until % 3600u) &&
               q->since < q->until && q->until-q->since <= MAX_DETAIL && q->until <= end;
    if (q->since || q->until) return 0;
    q->until = end;
    if (!strcmp(period, "today")) {
        time_t wall = (time_t)now;
        struct tm tm;
        if (!localtime_r(&wall, &tm)) return 0;
        tm.tm_sec = tm.tm_min = tm.tm_hour = 0;
        tm.tm_isdst = -1;
        time_t midnight = mktime(&tm);
        if (midnight <= 0 || (u64)midnight > now || midnight % 3600) return 0;
        q->since = (u64)midnight;
    } else {
        unsigned span = !strcmp(period, "7d") ? HOUR_BUCKETS : !strcmp(period, "24h") ? 24u : 0;
        if (!span || end < span*3600u) return 0;
        q->since = end - span*3600u;
    }
    return 1;
}

/* Cursors freeze the original time bounds and the next ordinal. If a
 * concurrent wrap consumes part of that interval, return any retained
 * records with gap=true. Never restart at newer records or another lease. */
static const char *history_cursor(struct history_query *a, struct page_query *q,
                                  const struct state *s)
{
    const struct history *h = s->history;
    a->oldest = h->visit_high-h->visit_count+1u;
    q->next = h->visit_high;
    const char *p = a->cursor;
    if (!p || !*p) return NULL;
    const char *end = p + strlen(p);
    size_t size = strlen(s->detail_epoch);
    if (*p++ != 'v') return PAGE_INVALID;
    if (strncmp(p, s->detail_epoch, size)) return PAGE_EXPIRED;
    p += size;
    u64 oldest, since, until, hash;
    if (p == end || *p++ != ':' || !ev_uint(&p, end, &q->next) ||
        p == end || *p++ != ':' || !ev_uint(&p, end, &oldest) ||
        p == end || *p++ != ':' || !ev_uint(&p, end, &since) ||
        p == end || *p++ != ':' || !ev_uint(&p, end, &until) ||
        p == end || *p++ != ':' || !ev_uint(&p, end, &hash) ||
        p != end || hash != q->filter || !oldest || oldest > q->next ||
        q->next > h->visit_high || oldest > a->oldest ||
        !since || since >= until || until-since > MAX_DETAIL ||
        since % 3600u || until % 3600u ||
        (!strcmp(a->period, "hours") && (q->since != since || q->until != until)))
        return PAGE_INVALID;
    a->gap = a->oldest > oldest;
    q->since = since;
    q->until = until;
    return NULL;
}

static const char *history_parse(struct page_buffers *b, struct history_query *a,
                                 size_t n, const struct state *s)
{
    const struct history *h = s->history;
    struct page_query *q = &b->q;
    char *fields[7], *p = b->request+2, *end = b->request+n;
    static const unsigned sizes[] = {5, 20, 20, 7, PAGE_IDS_BYTES, 6144, 160};
    unsigned visits = b->request[1] == 'V';
    if (n <= 2 || n > PAGE_REQUEST || memchr(p, 0, n-2) ||
        !page_split(fields, sizes, 6+visits, &p, end) || p != end ||
        !decimal(fields[1], &q->since) || !decimal(fields[2], &q->until) ||
        !history_bounds(q, fields[0], h->wall)) return PAGE_INVALID;
    a->period = fields[0];
    a->scope = fields[3];
    a->ids = fields[4];
    a->clients = fields[5];
    a->cursor = visits ? fields[6] : NULL;

    q->filter = 14695981039346656037ull;
    for (p = fields[0]; p < (visits ? fields[6] : end); ++p)
        q->filter = (q->filter ^ (unsigned char)*p) * 1099511628211ull;
    /* Keep the original selection for echo. page_selection splits its
     * input in place and rejects malformed and oversized lists. */
    size_t ids = strlen(a->ids)+1;
    memcpy(b->reply, a->ids, ids);
    strcpy(b->reply+ids, a->clients);
    if (!page_selection(q, a->scope, b->reply, b->reply+ids, s->multiple))
        return PAGE_INVALID;
    const char *err = visits ? history_cursor(a, q, s) : NULL;
    if (err) return err;
    for (unsigned i = 0; i < s->ndev; ++i) {
        const struct device *d = &s->devices[i];
        a->devices[i].selected = page_device_match(q, d->family, d->ifindex, d->addr);
        a->devices[i].id = i;
    }
    for (unsigned i = 0; i <= s->rules.count; ++i) {
        struct fl_service item;
        if (i && !fl_service_at(&s->rules, i-1u, &item)) return PAGE_UNAVAILABLE;
        a->services[i].id = i ? item.service_id : 0;
        a->services[i].selected = page_service_match(q, a->services[i].id);
    }
    u64 from = h->begin;
    if (visits && h->visit_evicted && h->visit_count)
        from = history_visit(s->history, a->oldest)->stamp;
    a->covered_from = from > q->since ? from : q->since;
    a->covered_until = h->wall+1u < q->until ? h->wall+1u : q->until;
    if (a->covered_from >= a->covered_until) a->covered_from = a->covered_until = 0;
    return NULL;
}

static void history_add(struct history_sum *sum, const struct history_key *k, u64 hour)
{
    increment(&sum->bytes, k->bytes.up, k->bytes.down);
    sum->bytes.flows = add(sum->bytes.flows, k->bytes.flows);
    if (!sum->first || hour+k->first < sum->first) sum->first = hour+k->first;
    if (hour+k->last > sum->last) sum->last = hour+k->last;
}

static void history_write(FILE *out, const struct history_sum *sum)
{
    fprintf(out, "\"up\":\"%llu\",\"down\":\"%llu\",\"flows\":\"%llu\","
                 "\"first\":%llu,\"last\":%llu}", sum->bytes.up, sum->bytes.down,
            sum->bytes.flows, sum->first, sum->last);
}

static int history_compare(const void *a, const void *b)
{
    const struct history_sum *x = a, *y = b;
    u64 left = x->bytes.up + x->bytes.down, right = y->bytes.up + y->bytes.down;
    int overflow = (right < y->bytes.up) - (left < x->bytes.up);
    if (overflow) return overflow;
    if (left != right) return left < right ? 1 : -1;
    return (x->id > y->id) - (x->id < y->id);
}

static unsigned history_rank(struct history_sum *items, unsigned count)
{
    unsigned n = 0;
    for (unsigned i = 0; i < count; ++i)
        if (items[i].first) items[n++] = items[i];
    qsort(items, n, sizeof(*items), history_compare);
    return n;
}

static int history_totals(FILE *out, struct history_query *a, const struct page_query *q,
                          const struct state *s)
{
    const struct history *h = s->history;
    struct history_sum total = {0};
    u64 lost = 0;
    unsigned written = 0;
    fprintf(out, "\"capacity\":%u,\"buckets\":%u,\"rows\":[", h->capacity, h->used);
    for (u64 start = q->since; start < q->until; start += 3600u) {
        if (start + 3600u <= h->begin || start > h->wall) continue;
        const struct history_window *w = &h->windows[start / 3600u % HOUR_BUCKETS];
        struct history_sum row = {0};
        lost = add(lost, w->lost);
        for (unsigned i = 0; i < w->count; ++i) {
            const struct history_key *k = &h->keys[(w->start+i) & (h->capacity-1u)];
            struct history_sum *device = &a->devices[k->device-1u];
            struct history_sum *service = &a->services[k->service];
            if (!device->selected || !service->selected) continue;
            history_add(&row, k, start);
            history_add(&total, k, start);
            history_add(device, k, start);
            history_add(service, k, start);
        }
        if (!row.first) continue;
        fprintf(out, "%s{\"hour\":%llu,", written++ ? "," : "", start);
        history_write(out, &row);
    }
    u64 first_seq = s->last_record - detail_count(s) + 1u;
    u64 oldest = first_seq <= h->restored ? h->restore_min :
                 s->last_record ? h->started[row_slot(s, first_seq)] : 0;
    fprintf(out, "],\"evicted\":%llu,\"partial\":%s,\"detail_from\":%llu,"
                 "\"detail_until\":%llu,\"total\":{", lost,
            BOOL(lost || h->reset || h->begin > q->since), oldest, oldest ? h->detail_end : 0);
    history_write(out, &total);
    unsigned devices = history_rank(a->devices, s->ndev);
    fprintf(out, ",\"clients_partial\":%s,\"clients_rank\":[", BOOL(devices > HISTORY_CLIENTS));
    for (unsigned i = 0; i < devices && i < HISTORY_CLIENTS; ++i) {
        struct history_sum *d = &a->devices[i];
        const struct device *dev = &s->devices[d->id];
        char ip[INET6_ADDRSTRLEN];
        fprintf(out, "%s{\"client\":\"%s", i ? "," : "", address(dev->family, dev->addr, ip));
        if (s->multiple) fprintf(out, "@%u", dev->ifindex);
        fputs("\",", out);
        history_write(out, d);
    }
    unsigned services = history_rank(a->services, s->rules.count+1u);
    fputs("],\"services\":[", out);
    written = 0;
    while (written < services && written < HISTORY_SERVICES) {
        long pos = ftell(out);
        if (pos < 0) return 0;
        if ((size_t)pos > PAGE_BYTES - 320u) break;
        const struct history_sum *sum = &a->services[written];
        fprintf(out, "%s{\"id\":%u,", written++ ? "," : "", sum->id);
        history_write(out, sum);
    }
    fprintf(out, "],\"services_partial\":%s}\n", BOOL(written < services));
    return 1;
}

static void history_visits(FILE *out, struct history_query *a, struct page_query *q,
                           const struct state *s)
{
    struct history *h = s->history;
    fprintf(out, "\"capacity\":%u,\"total\":%u,\"evicted\":%llu,\"gap\":%s,"
                 "\"partial\":%s,\"rows\":[", h->visit_capacity, h->visit_count,
            h->visit_evicted, BOOL(a->gap),
            BOOL(h->reset || h->visit_missed || a->covered_from != q->since));
    unsigned written = 0;
    while (q->next >= a->oldest) {
        const struct visit *v = history_visit(h, q->next);
        if (v->stamp < q->since) { q->next = 0; break; }
        if (v->stamp < q->until && a->devices[v->device-1u].selected &&
            a->services[v->service].selected) {
            if (written == VISIT_LIMIT) break;
            const struct device *d = &s->devices[v->device-1u];
            char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN], host[FLOWLOOM_MAX_HOST+1u];
            unsigned n = h->pool - v->offset;
            if (n > v->length) n = v->length;
            memcpy(host, h->names+v->offset, n);
            memcpy(host+n, h->names, v->length-n);
            host[v->length] = 0;
            fprintf(out, "%s{\"seq\":\"%llu\",\"client\":\"%s\",\"dst\":\"%s\","
                         "\"port\":%u,\"sport\":%u,\"proto\":\"tcp\",\"id\":%u,"
                         "\"last\":%llu,\"evidence\":\"%s\",\"host\":",
                    written++ ? "," : "", q->next, address(d->family, d->addr, client),
                    address(d->family, v->remote, dst), v->port, v->sport,
                    a->services[v->service].id, v->stamp, v->http ? "http_host" : "tls_sni");
            json(out, host);
            wipe(host, sizeof(host));
            if (s->multiple) fprintf(out, ",\"ifindex\":%u", d->ifindex);
            fputc('}', out);
        }
        --q->next;
    }
    fputs("],\"next\":\"", out);
    if (q->next >= a->oldest)
        fprintf(out, "v%s:%llu:%llu:%llu:%llu:%llu", s->detail_epoch, q->next,
                a->oldest, q->since, q->until, q->filter);
    fputs("\"}\n", out);
}

static const char *history_render(struct page_buffers *b, size_t n, struct state *s)
{
    if (!s->history) return HISTORY_MEMORY;
    time_t wall = time(NULL);
    if (wall <= 0) return PAGE_UNAVAILABLE;
    history_tick(s->history, (u64)wall);
    size_t bytes = sizeof(struct history_query) + (s->rules.count+1u)*sizeof(struct history_sum);
    struct history_query *a = calloc(1, bytes);
    if (!a) return HISTORY_MEMORY;
    const char *error = history_parse(b, a, n, s);
    if (!error) {
        FILE *out = fmemopen(b->reply, sizeof(b->reply), "w");
        if (!out) error = PAGE_UNAVAILABLE;
        else {
            struct page_query *q = &b->q;
            fprintf(out, "{\"ok\":true,\"epoch\":\"%s\",\"period\":\"%s\","
                         "\"since\":%llu,\"until\":%llu,\"scope\":\"%s\",\"ids\":\"%s\","
                         "\"clients\":\"%s\",\"covered_from\":%llu,\"covered_until\":%llu,",
                    s->detail_epoch, a->period, q->since, q->until, a->scope,
                    a->ids, a->clients, a->covered_from, a->covered_until);
            if (a->cursor) history_visits(out, a, q, s);
            else if (!history_totals(out, a, q, s)) error = PAGE_UNAVAILABLE;
            if (ferror(out)) error = PAGE_UNAVAILABLE;
            if (fclose(out)) error = PAGE_UNAVAILABLE;
        }
    }
    wipe(a, bytes);
    free(a);
    return error ? error : b->reply;
}
#endif
