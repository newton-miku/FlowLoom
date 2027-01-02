/* SPDX-License-Identifier: GPL-2.0-only */
/* Optional Linux-only HTTP metadata. Reuse a validated first request while
 * the ordinary handshake slot is still owned by finalize(). */
#ifndef FLOWLOOM_HTTP_DIAG_H
#define FLOWLOOM_HTTP_DIAG_H
#include <strings.h>

#define HTTP_DIAG_ROWS 64u
#define HTTP_DIAG_NS (300ull * FL_SECOND_NS)
#define HTTP_DIAG_EXPIRED "{\"ok\":false,\"error\":\"expired\"}\n"
#define HTTP_DIAG_UNAVAILABLE "{\"ok\":false,\"error\":\"unavailable\"}\n"

struct http_diag_row {
    struct fl_key key;
    unsigned depth, service_id;
    u64 last;
    const char *method, *ext; /* static allowlist entries only */
    char host[FLOWLOOM_MAX_HOST + 1u];
};
struct http_diag {
    u64 start_ns;
    unsigned next, count;
    char epoch[40];
    struct http_diag_row rows[HTTP_DIAG_ROWS];
};
_Static_assert(sizeof(struct http_diag) <= 32u * 1024u, "HTTP diagnostics memory budget");

static int http_diag_available(const struct state *s)
{
    return online(s) && s->observe && s->http && s->rules.archive;
}

static unsigned http_diag_left(const struct http_diag *d, u64 ns)
{
    if (!d || ns < d->start_ns || ns - d->start_ns >= HTTP_DIAG_NS) return 0;
    return (unsigned)((HTTP_DIAG_NS - (ns - d->start_ns) + FL_SECOND_NS - 1u) / FL_SECOND_NS);
}

static void clear_http_diag(struct state *s)
{
    if (!s->diag) return;
    wipe(s->diag, sizeof(*s->diag));
    free(s->diag);
    s->diag = NULL;
}

static void http_diag_status(FILE *out, const struct state *s)
{
    int available = http_diag_available(s);
    const struct http_diag *d = s->diag;
    unsigned left = available && d ? http_diag_left(d, monotonic_ns()) : 0;
    fprintf(out, "\"http_diag\":{\"available\":%s,\"left\":%u,"
                 "\"epoch\":\"%s\",\"count\":%u,\"capacity\":%u},",
            BOOL(available), left, left ? d->epoch : "", left ? d->count : 0u, HTTP_DIAG_ROWS);
}

/* Match in place. Unknown bytes never reach the diagnostic record. */
static const char *http_method(const uint8_t *p, size_t n)
{
    static const char *const methods[] = {
        "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE"
    };
    for (unsigned i = 0; i < sizeof(methods) / sizeof(methods[0]); ++i)
        if (strlen(methods[i]) == n && !memcmp(p, methods[i], n)) return methods[i];
    return NULL;
}

static const char *http_ext(const uint8_t *p, size_t n)
{
    static const char *const exts[] = {
        "html", "htm", "js", "css", "json", "xml", "png", "jpg", "jpeg",
        "webp", "gif", "svg", "ico", "woff", "woff2", "pdf", "zip", "gz",
        "xz", "zst", "tar", "deb", "rpm", "apk", "ipk", "exe", "msi",
        "mp4", "ts", "m3u8"
    };
    for (unsigned i = 0; i < sizeof(exts) / sizeof(exts[0]); ++i)
        if (strlen(exts[i]) == n && !strncasecmp((const char *)p, exts[i], n)) return exts[i];
    return "";
}

static void capture_http(struct state *s, const struct flow *f, const struct fl_result *r)
{
    struct http_diag *d = s->diag;
    /* TCX born and CLOCK_MONOTONIC share the same nanosecond clock. A
     * delayed final event for an older flow cannot enter a new session. */
    if (f->born < d->start_ns) return;
    const struct flowloom_engine *h = &s->samples[f->slot - 1u].handshake.core;
    const uint8_t *end = h->bytes + h->max_end;
    const uint8_t *space = memchr(h->bytes, ' ', h->max_end);
    if (!space || space + 1 == end || space[1] != '/') return;
    const char *method = http_method(h->bytes, (size_t)(space - h->bytes));
    if (!method) return;

    unsigned depth = 0;
    const uint8_t *p = space + 1, *segment = NULL, *dot = NULL;
    for (; p < end && *p != ' ' && *p != '?' && *p != '#'; ++p) {
        if (*p == '/') {
            segment = dot = NULL;
        } else if (!segment) {
            segment = p;
            if (depth < 32) ++depth;
        } else if (*p == '.') dot = p;
    }
    if (p == end) return;
    const char *ext = dot ? http_ext(dot + 1, (size_t)(p - dot - 1)) : "";
    u64 ns = monotonic_ns();
    if (!http_diag_available(s) || !http_diag_left(d, ns)) { clear_http_diag(s); return; }
    if (f->born > ns) return;
    struct http_diag_row *row = &d->rows[d->next];
    row->key = f->key;
    row->last = (u64)time(NULL);
    row->method = method;
    row->depth = depth;
    row->ext = ext;
    row->service_id = r->service_id;
    memcpy(row->host, r->host, sizeof(row->host));
    d->next = (d->next + 1u) % HTTP_DIAG_ROWS;
    if (d->count < HTTP_DIAG_ROWS) ++d->count;
}

static void http_diag_emit(FILE *out, const struct state *s, const struct http_diag_row *row)
{
    char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN];
    struct fl_service service;
    const struct fl_key *k = &row->key;
    fprintf(out, "{\"last\":%llu,\"client\":\"%s\",\"dst\":\"%s\","
                 "\"sport\":%u,\"port\":80,\"host\":",
            row->last, address(k->family, k->client, client),
            address(k->family, k->remote, dst), k->sport);
    json(out, row->host);
    fprintf(out, ",\"method\":\"%s\",\"depth\":%u,\"ext\":\"%s\",\"id\":%u,\"name\":",
            row->method, row->depth, row->ext, row->service_id);
    json(out, row->service_id && fl_service_by_id(&s->rules, row->service_id, &service)
              ? service.service : "");
    if (s->multiple) fprintf(out, ",\"ifindex\":%u", k->ifindex);
    fputc('}', out);
}

static const char *http_diag_read(struct state *s, char *reply, size_t cap, unsigned left)
{
    const struct http_diag *d = s->diag;
    if (!left) return HTTP_DIAG_EXPIRED;
    if (!reply) return HTTP_DIAG_UNAVAILABLE;
    FILE *out = fmemopen(reply, cap, "w");
    if (!out) return HTTP_DIAG_UNAVAILABLE;
    fprintf(out, "{\"ok\":true,\"epoch\":\"%s\",\"left\":%u,\"capacity\":%u,\"rows\":[",
            d->epoch, left, HTTP_DIAG_ROWS);
    for (unsigned i = 0; i < d->count; ++i) {
        unsigned at = (d->next + HTTP_DIAG_ROWS - 1u - i) % HTTP_DIAG_ROWS;
        if (i) fputc(',', out);
        http_diag_emit(out, s, &d->rows[at]);
    }
    fputs("]}\n", out);
    int ok = !fflush(out) && !ferror(out);
    long size = ftell(out);
    if (fclose(out) || !ok || size <= 0 || (size_t)size >= cap) return HTTP_DIAG_UNAVAILABLE;
    reply[size] = 0;
    if (!http_diag_available(s) || !http_diag_left(d, monotonic_ns())) {
        clear_http_diag(s);
        return HTTP_DIAG_EXPIRED;
    }
    return reply;
}

static const char *http_diag_request(struct state *s, char action, char *reply, size_t cap)
{
    unsigned left = http_diag_available(s) && s->diag ? http_diag_left(s->diag, monotonic_ns()) : 0;
    if (!left) clear_http_diag(s);
    if (action == 'R') return http_diag_read(s, reply, cap, left);
    if (action == 'S') {
        if (!http_diag_available(s)) return HTTP_DIAG_UNAVAILABLE;
        if (left) return "{\"ok\":false,\"error\":\"active\"}\n";
        if (l0_memory().critical || !(s->diag = calloc(1, sizeof(*s->diag))))
            return "{\"ok\":false,\"error\":\"memory\"}\n";
        s->diag->start_ns = monotonic_ns();
        snprintf(s->diag->epoch, sizeof(s->diag->epoch), "%llu-%u",
                 s->diag->start_ns, (unsigned)getpid());
    } else if (action == 'X') clear_http_diag(s);
    else return "{\"ok\":false,\"error\":\"invalid\"}\n";
    if (!publish(s, s->status, status)) {
        clear_http_diag(s);
        return HTTP_DIAG_UNAVAILABLE;
    }
    return "{\"ok\":true}\n";
}
#endif
