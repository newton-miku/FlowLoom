/* SPDX-License-Identifier: GPL-2.0-only */
/* Owner-only one-minute, single-client trace. No persistent snapshots. */
#ifndef FLOWLOOM_TRACE_DIAG_H
#define FLOWLOOM_TRACE_DIAG_H
#include "trace_row.h"
#include "trace_fields.h"
#include "trace_http.h"
#include "udp_trace.h"

#define TRACE_NS (60ull * FL_SECOND_NS)
#define TRACE_PAGE_ROWS 16u
#define TRACE_WIRE 96u
#define TRACE_INVALID "{\"ok\":false,\"error\":\"invalid\"}\n"
#define TRACE_MEMORY "{\"ok\":false,\"error\":\"memory\"}\n"

struct trace_ring {
    struct trace_row *rows;
    unsigned capacity, next, count;
    u64 evicted;
};
struct trace_diag {
    struct fl_key filter;
    struct udp_trace sampler;
    struct trace_ring http, udp;
    u64 start_ns, next_memory, seq;
    char epoch[40];
};
_Static_assert(sizeof(struct trace_diag) + 256u * sizeof(struct trace_row) <= 272u * 1024u,
               "maximum userspace trace session");

static unsigned trace_plan(struct l0_info mem)
{
    if (mem.critical) return 0;
    if (mem.available_kib > mem.total_kib) return 32;
    if (mem.available_kib >= 64u * 1024u) return 128;
    return mem.available_kib >= 24u * 1024u ? 64u : 32u;
}

static int trace_available(const struct state *s)
{ return online(s) && s->observe && s->rules.archive; }

static unsigned trace_left(const struct state *s, u64 ns)
{
    if (!s->trace || !trace_available(s) || ns < s->trace->start_ns) return 0;
    u64 elapsed = ns - s->trace->start_ns;
    return elapsed >= TRACE_NS ? 0 : (unsigned)((TRACE_NS-elapsed+FL_SECOND_NS-1u)/FL_SECOND_NS);
}

static void trace_status(FILE *out, const struct state *s)
{
    const struct trace_diag *d = s->trace;
    unsigned left = d ? trace_left(s,monotonic_ns()) : 0;
    fprintf(out,"\"trace_diag\":{\"available\":%s,\"http_available\":%s,\"left\":%u,"
                "\"epoch\":\"%s\",\"count\":%u,\"capacity\":%u},",
            BOOL(trace_available(s)),BOOL(http_diag_available(s)),left,left ? d->epoch : "",
            left ? d->http.count + d->udp.count : 0u,
            left ? d->http.capacity + d->udp.capacity : 0u);
}

static void trace_free_ring(struct trace_ring *ring)
{
    if (ring->rows) {
        wipe(ring->rows,ring->count * sizeof(*ring->rows));
        free(ring->rows);
    }
    memset(ring,0,sizeof(*ring));
}

static void clear_trace(struct state *s)
{
    struct trace_diag *d = s->trace;
    if (!d) return;
    if (d->sampler.count) udp_trace_close(&d->sampler);
    trace_free_ring(&d->http);
    trace_free_ring(&d->udp);
    wipe(d,sizeof(*d));
    free(d);
    s->trace = NULL;
}

static void trace_store(struct trace_diag *d, struct trace_ring *ring, struct trace_row *row)
{
    row->order = ++d->seq;
    row->last = (u64)time(NULL);
    ring->rows[ring->next] = *row;
    ring->next = (ring->next + 1u) % ring->capacity;
    if (ring->count == ring->capacity) ++ring->evicted;
    else ++ring->count;
}

static void trace_http(struct state *s, const struct flow *f, const struct fl_result *result)
{
    struct trace_diag *d = s->trace;
    if (!d->http.capacity || f->born < d->start_ns || f->key.family != d->filter.family ||
        memcmp(f->key.client,d->filter.client,16)) return;
    u64 ns = monotonic_ns();
    if (!trace_left(s,ns)) { clear_trace(s); return; }
    if (f->born > ns) return;
    struct trace_row row = { .key = f->key };
    memcpy(row.host,result->host,sizeof(row.host));
    if (trace_http_request(&row,&s->samples[f->slot-1u].handshake.core))
        trace_store(d,&d->http,&row);
    wipe(&row,sizeof(row));
}

static void trace_poll(struct state *s, u64 ns, const struct pollfd *fds, unsigned count)
{
    struct trace_diag *d = s->trace;
    if (!trace_left(s,ns)) { clear_trace(s); return; }
    if (ns >= d->next_memory) {
        d->next_memory = ns + 10u * FL_SECOND_NS;
        if (l0_memory().critical) { clear_trace(s); return; }
    }
    int ready = 0;
    for (unsigned i = 0; i < count; ++i) {
        if (fds[i].revents & (POLLERR | POLLHUP | POLLNVAL)) { clear_trace(s); return; }
        if (fds[i].revents & POLLIN) ready = 1;
    }
    if (!ready) return;
    /* A noisy interface must yield to ordinary traffic and RPC work. */
    for (unsigned i = 0; i < 16; ++i) {
        struct trace_row row = {0};
        int rc = udp_trace_next(&d->sampler,&row);
        if (rc == 1) trace_store(d,&d->udp,&row);
        wipe(&row,sizeof(row));
        if (rc < 0) { clear_trace(s); return; }
        if (!rc) return;
    }
}

static void trace_emit(FILE *out, const struct trace_row *r)
{
    char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN];
    const struct fl_key *k = &r->key;
    fprintf(out,"{\"seq\":%llu,\"last\":%llu,\"client\":\"%s\",\"dst\":\"%s\","
                "\"sport\":%u,\"port\":%u,\"proto\":\"%s\",\"protocol\":",
            r->order,r->last,address(k->family,k->client,client),address(k->family,k->remote,dst),
            k->sport,k->port,k->proto == 6 ? "tcp" : "udp");
    json(out,r->protocol);
    fputs(",\"host\":",out);
    json(out,r->host);
    fputs(",\"summary\":",out);
    json(out,r->summary);
    fputs(",\"detail\":\"",out);
    for (const char *p = r->detail; *p; ++p) {
        if (*p == '\n') { fputs("\\n",out); continue; }
        if (*p == '"' || *p == '\\') fputc('\\',out);
        fputc(*p >= ' ' && *p <= '~' ? *p : ' ',out);
    }
    fprintf(out,"\",\"redacted\":%s,\"truncated\":%s}",BOOL(r->redacted),BOOL(r->truncated));
}

/* Merge both rings newest-first without copying payloads or holding a
 * second snapshot. An overwritten cursor never invalidates surviving rows. */
static const struct trace_row *trace_prior(const struct trace_ring *ring, unsigned *offset,
                                           u64 before)
{
    while (*offset < ring->count) {
        unsigned i = (ring->next + ring->capacity - 1u - *offset) % ring->capacity;
        if (ring->rows[i].order < before) return &ring->rows[i];
        ++*offset;
    }
    return NULL;
}

static const char *trace_read(struct state *s, char *reply, size_t cap, unsigned left,
                              const char *epoch, u64 before)
{
    const struct trace_diag *d = s->trace;
    if (!left) return HTTP_DIAG_EXPIRED;
    if (epoch && strcmp(epoch,d->epoch)) return "{\"ok\":false,\"error\":\"stale\"}\n";
    if (epoch && before > d->seq) return TRACE_INVALID;
    if (!reply) return HTTP_DIAG_UNAVAILABLE;
    FILE *out = fmemopen(reply,cap,"w");
    if (!out) return HTTP_DIAG_UNAVAILABLE;
    if (d->udp.capacity) udp_trace_stats(&s->trace->sampler);
    char client[INET6_ADDRSTRLEN];
    fprintf(out,"{\"ok\":true,\"epoch\":\"%s\",\"left\":%u,\"mode\":\"%s\","
                "\"client\":\"%s\",\"port\":%u,\"capacity\":%u,\"count\":%u,"
                "\"http_capacity\":%u,\"udp_capacity\":%u,"
                "\"http_evicted\":%llu,\"udp_evicted\":%llu,"
                "\"udp_dequeued\":%llu,\"udp_limited\":%llu,"
                "\"udp_rejected\":%llu,\"udp_dropped\":%llu,\"rows\":[",
            d->epoch,left,d->http.capacity ? (d->udp.capacity ? "both" : "http") : "udp",
            address(d->filter.family,d->filter.client,client),d->filter.port,
            d->http.capacity + d->udp.capacity,d->http.count + d->udp.count,
            d->http.capacity,d->udp.capacity,d->http.evicted,d->udp.evicted,
            d->sampler.dequeued,d->sampler.limited,d->sampler.rejected,d->sampler.dropped);
    unsigned h = 0, u = 0;
    u64 next = 0;
    for (unsigned i = 0;; ++i) {
        const struct trace_row *a = trace_prior(&d->http,&h,before);
        const struct trace_row *b = trace_prior(&d->udp,&u,before);
        if (!a && !b) { next = 0; break; }
        if (i == TRACE_PAGE_ROWS) break;
        const struct trace_row *row;
        if (!b || (a && a->order > b->order)) { row = a; ++h; }
        else { row = b; ++u; }
        if (i) fputc(',',out);
        trace_emit(out,row);
        next = row->order;
    }
    fprintf(out,"],\"next\":%llu}\n",next);
    int ok = !fflush(out) && !ferror(out);
    long size = ftell(out);
    if (fclose(out) || !ok || size <= 0 || (size_t)size >= cap) return HTTP_DIAG_UNAVAILABLE;
    reply[size] = 0;
    if (!trace_left(s,monotonic_ns())) {
        clear_trace(s);
        return HTTP_DIAG_EXPIRED;
    }
    return reply;
}

static int trace_ring_open(struct trace_ring *ring, unsigned n)
{
    ring->rows = calloc(n,sizeof(*ring->rows));
    if (ring->rows) ring->capacity = n;
    return ring->rows != NULL;
}

static const char *trace_start(struct state *s, const char *mode, const char *client, const char *port)
{
    struct fl_key filter = {0};
    u64 n;
    int http = !strcmp(mode,"http") || !strcmp(mode,"both");
    int udp = !strcmp(mode,"udp") || !strcmp(mode,"both");
    if ((!http && !udp) || !decimal(port,&n) || n > UINT16_MAX || (!udp && n) ||
        !udp_trace_port((unsigned)n)) return TRACE_INVALID;
    filter.port = (fl_u16)n;
    filter.family = strchr(client,':') ? 6 : 4;
    static const unsigned char zero[16];
    if (inet_pton(filter.family == 4 ? AF_INET : AF_INET6,client,filter.client) != 1 ||
        (filter.family == 4 ? !filter.client[0] || filter.client[0] >= 224 :
         filter.client[0] == 0xff || !memcmp(filter.client,zero,16))) return TRACE_INVALID;
    if (!trace_available(s) || (http && !s->http)) return HTTP_DIAG_UNAVAILABLE;
    if (s->trace) return "{\"ok\":false,\"error\":\"active\"}\n";
    unsigned plan = trace_plan(l0_memory());
    if (!plan || !(s->trace = calloc(1,sizeof(*s->trace)))) return TRACE_MEMORY;
    struct trace_diag *d = s->trace;
    d->filter = filter;
    while (plan) {
        if ((!http || trace_ring_open(&d->http,plan)) &&
            (!udp || trace_ring_open(&d->udp,plan))) break;
        trace_free_ring(&d->http);
        trace_free_ring(&d->udp);
        plan /= 2;
        if (plan < 32u) { clear_trace(s); return TRACE_MEMORY; }
    }
    d->start_ns = monotonic_ns();
    d->next_memory = d->start_ns + 10u * FL_SECOND_NS;
    snprintf(d->epoch,sizeof(d->epoch),"%llu-%u",d->start_ns,(unsigned)getpid());
    if (udp && !udp_trace_open(&d->sampler,s->iface,&filter,d->udp.capacity)) {
        clear_trace(s);
        return "{\"ok\":false,\"error\":\"udp_unavailable\"}\n";
    }
    return NULL;
}

/* Separate binary tag and exact, NUL-free LF-separated fields. The r19
 * two-byte commands and ordinary records-page requests cannot select this. */
static const char *trace_request(struct state *s, char *msg, size_t len, char *reply, size_t cap)
{
    if (len < 3 || len > TRACE_WIRE || memchr(msg+2,0,len-2)) return TRACE_INVALID;
    char action = msg[2], *p = msg+3, *end = msg+len, *f[3];
    unsigned count = 0;
    while (p != end) {
        char *sep = memchr(p,'\n',(size_t)(end-p));
        if (count == 3 || !sep || sep == p) return TRACE_INVALID;
        f[count++] = p;
        *sep = 0;
        p = sep+1;
    }
    unsigned left = s->trace ? trace_left(s,monotonic_ns()) : 0;
    if (!left) clear_trace(s);
    if (action == 'R') {
        u64 before = UINT64_MAX;
        if (count) {
            if (count != 2 || !decimal(f[1],&before) || !before) return TRACE_INVALID;
            const char *cur = f[0], *finish = cur + strlen(cur);
            u64 value;
            if (!ev_uint(&cur,finish,&value) || cur == finish || *cur++ != '-' ||
                !ev_uint(&cur,finish,&value) || cur != finish) return TRACE_INVALID;
        }
        return trace_read(s,reply,cap,left,count ? f[0] : NULL,before);
    }
    if (action == 'S' && count == 3) {
        const char *err = trace_start(s,f[0],f[1],f[2]);
        if (err) return err;
    } else if (action == 'X' && !count) clear_trace(s);
    else return TRACE_INVALID;
    if (!publish(s,s->status,status)) {
        clear_trace(s);
        return HTTP_DIAG_UNAVAILABLE;
    }
    return "{\"ok\":true}\n";
}
#endif
