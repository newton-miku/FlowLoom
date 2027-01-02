/* SPDX-License-Identifier: GPL-2.0-only */
/* One bounded request at a time, interleaved with batches of observer events.
 * The shared browse cache is in RAM. Requests never appear in process argv. */
#ifndef FLOWLOOM_RECORDS_PAGE_H
#define FLOWLOOM_RECORDS_PAGE_H

#define PAGE_REQUEST 11000u
#define PAGE_BYTES 65536u
#define PAGE_LIMIT 64u
#define PAGE_SCAN 512u
#define PAGE_INVALID "{\"ok\":false,\"error\":\"invalid\"}\n"
#define PAGE_EXPIRED "{\"ok\":false,\"error\":\"expired\"}\n"
#define PAGE_STALE "{\"ok\":false,\"error\":\"stale\"}\n"
#define PAGE_UNAVAILABLE "{\"ok\":false,\"error\":\"unavailable\"}\n"

struct page_client {
    unsigned family, ifindex;
    unsigned char ip[16];
};
struct page_query {
    unsigned limit, nids, nclients, nterms;
    unsigned ids[2048];
    struct page_client clients[MAX_DEVICES];
    const char *terms[128];
    int scope, ascending;
    u64 high, next, filter;
};
struct page_buffers {
    char request[PAGE_REQUEST + 1];
    char reply[PAGE_BYTES + 1];
    struct page_query q;
};

static int page_compare(const void *a, const void *b)
{
    unsigned x = *(const unsigned *)a, y = *(const unsigned *)b;
    return (x > y) - (x < y);
}

static void page_lower(char *s)
{
    for (; *s; ++s) if (*s >= 'A' && *s <= 'Z') *s += 'a' - 'A';
}

/* The web client normalizes whitespace before writing the six-line request. */
static int page_filters(struct page_query *q, char *p, size_t n, int multiple,
                        const char **cursor)
{
    char *fields[6], *end = p + n;
    static const unsigned sizes[] = {160, 2, 7, 4096, 6144, 256};
    if (!n || n > PAGE_REQUEST || memchr(p, 0, n)) return 0;
    for (unsigned i = 0; i < 6; ++i) {
        fields[i] = p;
        char *sep = memchr(p, '\n', (size_t)(end - p));
        if (!sep || (unsigned)(sep - p) > sizes[i]) return 0;
        *sep = 0;
        p = sep + 1;
    }
    if (p != end) return 0;
    *cursor = fields[0];
    u64 value;
    if (!decimal(fields[1], &value) || !value || value > PAGE_LIMIT) return 0;
    q->limit = (unsigned)value;
    if (!strcmp(fields[2], "known")) q->scope = 1;
    else if (!strcmp(fields[2], "unknown")) q->scope = -1;
    else if (strcmp(fields[2], "all")) return 0;

    /* A consistency check only. Authorization is rechecked independently on
     * every request. Page size may change without invalidating a cursor. */
    q->filter = 14695981039346656037ull;
    for (p = fields[2]; p < end; ++p)
        q->filter = (q->filter ^ (unsigned char)*p) * 1099511628211ull;

    p = fields[3];
    if (*p) {
        char *item;
        while ((item = strsep(&p, ","))) {
            if (q->nids >= sizeof(q->ids)/sizeof(q->ids[0]) ||
                !decimal(item, &value) || !value || value > UINT32_MAX) return 0;
            q->ids[q->nids++] = (unsigned)value;
        }
        qsort(q->ids, q->nids, sizeof(q->ids[0]), page_compare);
    }
    p = fields[4];
    if (*p) {
        char *item;
        while ((item = strsep(&p, ","))) {
            if (q->nclients >= MAX_DEVICES) return 0;
            struct page_client *c = &q->clients[q->nclients++];
            char *at = strchr(item, '@');
            if (!!at != multiple) return 0;
            if (at) {
                *at++ = 0;
                if (!decimal(at, &value) || !value || value > UINT32_MAX) return 0;
                c->ifindex = (unsigned)value;
            }
            c->family = strchr(item, ':') ? 6 : 4;
            if (inet_pton(c->family == 6 ? AF_INET6 : AF_INET, item, c->ip) != 1) return 0;
        }
    }
    p = fields[5];
    for (const char *c = p; *c; ++c)
        if ((unsigned char)*c < 32 || *c == 127) return 0;
    page_lower(p);
    char *term;
    while ((term = strsep(&p, " "))) {
        if (!*term) continue;
        if (q->nterms >= sizeof(q->terms)/sizeof(q->terms[0])) return 0;
        q->terms[q->nterms++] = term;
    }
    return 1;
}

/* Search labels mirror model.js. Keep numeric values and raw protocol fields
 * searchable too, including ports that differ between two DNS requests. */
static const char *page_label(const char *name, int evidence)
{
    static const struct { const char *name, *label; } labels[] = {
        {"none", "已识别"}, {"no_rule", "无匹配规则"}, {"no_evidence", "缺少证据"},
        {"budget", "观察预算已用完"}, {"truncated", "报文不完整"},
        {"malformed", "报文格式异常"}, {"ech_outer_only", "ECH 仅外层域名"},
        {"rule_conflict", "规则冲突"}, {"overlap_conflict", "重叠数据冲突"},
        {"unsupported", "暂不支持"}, {"pending", "待判定"},
        {"no_endpoint_rule", "无端点规则"}, {"missing_fragment", "缺少分片"},
        {"duplicate_ordinal", "分片序号重复"}, {"count_only", "仅计数模式"},
        {"unknown", "未知原因"}, {"udp_443", "UDP 443 · 未匹配端点"},
        {"udp_53", "UDP 53 · 未匹配端点"}, {"udp_other", "其他 UDP 端口 · 未匹配端点"},
        {"stun_binding", "STUN Binding 请求"}, {"turn_control", "TURN 控制请求"},
        {"tcp_other", "TCP · 未匹配端点"}, {"midstream", "从连接中途开始观察或 SYN 携带数据"},
        {"seq_unverified", "未能确认握手序列"}, {"http_disabled", "未开启 HTTP 观察"},
        {"no_syn_ack", "采样期间未见有效 SYN-ACK"}, {"no_client_data", "未收到客户端握手数据"},
        {"no_host", "握手或请求缺少主机名"}, {"endpoint", "服务端点"},
        {"tls_sni", "TLS SNI"}, {"tls", "TLS SNI"}, {"http_host", "HTTP Host"}, {"http", "HTTP Host"},
        {"stun_software", "STUN 软件标识"}, {"disco_magic", "Disco 报文标识"}
    };
    if (evidence && !strcmp(name, "none")) return "无证据";
    if (!*name) return "";
    for (unsigned i = 0; i < sizeof(labels)/sizeof(labels[0]); ++i)
        if (!strcmp(name, labels[i].name)) return labels[i].label;
    return "";
}

static int page_match(const struct page_query *q, const struct detail *d)
{
    const struct fl_result *r = &d->result;
    const struct fl_key *k = &d->key;
    if (q->scope && (r->service_id ? 1 : -1) != q->scope) return 0;
    unsigned id = r->service_id;
    if (q->nids && !bsearch(&id, q->ids, q->nids, sizeof(id), page_compare)) return 0;
    if (q->nclients) {
        unsigned i;
        for (i = 0; i < q->nclients; ++i) {
            const struct page_client *c = &q->clients[i];
            if (c->family == k->family && (!c->ifindex || c->ifindex == k->ifindex) &&
                !memcmp(c->ip, k->client, sizeof(c->ip))) break;
        }
        if (i == q->nclients) return 0;
    }
    if (!q->nterms) return 1;
    char words[1024], client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN];
    const char *gap = d->gap < GAP_COUNT ? gap_names[d->gap] : "";
    const char *ev = *r->evidence ? r->evidence : "none";
    const struct protocol_info *p = &protocol_info[d->protocol_index];
    snprintf(words, sizeof(words), "%s %s %s %s %u %u %u %s %s %s %s %s %s %s %s %s %s",
        address(k->family, k->client, client), address(k->family, k->remote, dst),
        r->host, k->proto == 6 ? "tcp" : "udp", k->port, k->sport, id, r->service,
        r->reason, page_label(r->reason, 0), gap, page_label(gap, 0), ev, page_label(ev, 1),
        p->id, p->label, p->confidence);
    page_lower(words);
    for (unsigned i = 0; i < q->nterms; ++i)
        if (!strstr(words, q->terms[i])) return 0;
    return 1;
}

static void page_touch(struct state *s, struct page_view *view)
{
    view->last_used = s->now;
    view->priority = ++s->page_tick;
}

/* A new first page may share an unchanged ring. The serial, not the live
 * revision, identifies a cursor's immutable view. Favor active traversals
 * over first-page polling when choosing the least recently used slot. */
static int page_begin_snapshot(struct state *s, struct page_view **out)
{
    u64 high = s->last_record;
    unsigned count = detail_count(s);
    struct page_view *view = &s->pages[0];
    for (unsigned i = 0; i < PAGE_VIEWS; ++i) {
        struct page_view *other = &s->pages[i];
        if (other->rows && other->high_seq == high && other->revision == s->detail_revision) {
            page_touch(s, other);
            *out = other;
            return 1;
        }
        if (other->reading < view->reading ||
            (other->reading == view->reading && other->priority < view->priority))
            view = other;
    }
    size_t bytes = (size_t)count * sizeof(struct detail);
    if (count != view->count) {
        struct l0_info mem = l0_memory();
        /* Reserve the entire new array before retiring an existing view.
         * If memory is scarce the old cursor remains usable. */
        if (mem.total_kib && mem.available_kib < 16384u + (bytes + 1023u) / 1024u)
            return 0;
        struct detail *rows = malloc(bytes);
        if (!rows) return 0;
        clear_page_snapshot(view);
        view->rows = rows;
    }
    /* Equal-sized arrays can be replaced in place: every byte is copied
     * before the single-threaded server handles the next request. */
    view->reading = 0;
    if (count) {
        unsigned start = row_slot(s, high - count + 1);
        unsigned end = s->detail_capacity - start;
        if (end > count) end = count;
        memcpy(view->rows, &s->rows[start], end * sizeof(*view->rows));
        if (count > end)
            memcpy(view->rows + end, s->rows, (count - end) * sizeof(*view->rows));
    }
    view->count = count;
    view->first_seq = count ? high - count + 1 : 0;
    view->high_seq = high;
    view->overwritten = s->overwritten;
    view->serial = ++s->page_serial;
    view->revision = s->detail_revision;
    page_touch(s, view);
    *out = view;
    return 1;
}

static const char *page_cursor(struct page_query *q, const char *cursor,
                               struct state *s, struct page_view **out)
{
    if (!*cursor || !strcmp(cursor, "oldest")) {
        q->ascending = !!*cursor;
        if (!page_begin_snapshot(s, out)) return PAGE_UNAVAILABLE;
        struct page_view *view = *out;
        if (q->ascending && view->count) view->reading = 1;
        q->high = view->high_seq;
        q->next = q->ascending ? view->first_seq : q->high;
        return NULL;
    }
    const char *p = cursor, *end = p + strlen(p);
    size_t size = strlen(s->detail_epoch);
    if (*p != 'a' && *p != 'd') return PAGE_INVALID;
    q->ascending = *p++ == 'a';
    if (strncmp(p, s->detail_epoch, size)) return PAGE_EXPIRED;
    p += size;
    u64 token, filter;
    if (p == end || *p++ != ':' || !ev_uint(&p, end, &token) ||
        p == end || *p++ != ':' || !ev_uint(&p, end, &q->high) ||
        p == end || *p++ != ':' || !ev_uint(&p, end, &q->next) ||
        p == end || *p++ != ':' || !ev_uint(&p, end, &filter) ||
        p != end || filter != q->filter) return PAGE_INVALID;
    struct page_view *view = NULL;
    for (unsigned i = 0; i < PAGE_VIEWS; ++i)
        if (s->pages[i].rows && s->pages[i].serial == token) { view = &s->pages[i]; break; }
    if (!view) return PAGE_STALE;
    if (q->high != view->high_seq || q->next > q->high || q->next < view->first_seq)
        return PAGE_INVALID;
    view->reading = 1;
    *out = view;
    page_touch(s, view);
    return NULL;
}

/* Each tuple is under 160 bytes even with saturated counters. Emit these
 * before the variable-length rows so the 64 KiB response cap still applies. */
static void write_hours(FILE *out, const struct state *s)
{
    unsigned count = 0;
    fputs("\"hours\":[", out);
    for (unsigned i = 0; i < HOUR_BUCKETS && i <= s->hour_last; ++i) {
        u64 hour = s->hour_last - i;
        const struct hour_bucket *b = &s->hours[hour % HOUR_BUCKETS];
        const struct tally *k = &b->known, *u = &b->unknown;
        if (b->hour != hour || !(k->flows || u->flows || k->up || k->down || u->up || u->down))
            continue;
        fprintf(out, "%s[%llu,%llu,%llu,\"%llu\",\"%llu\",\"%llu\",\"%llu\"]",
                count++ ? "," : "", hour * 3600u, k->flows, u->flows,
                k->up, k->down, u->up, u->down);
    }
    fputs("],", out);
}

static const char *page_render(struct page_buffers *b, size_t n, struct state *s)
{
    const char *cursor;
    struct page_query *q = &b->q;
    if (!page_filters(q, b->request, n, s->multiple, &cursor)) return PAGE_INVALID;
    struct page_view *view = NULL;
    const char *error = page_cursor(q, cursor, s, &view);
    if (error) return error;
    FILE *out = fmemopen(b->reply, sizeof(b->reply), "w");
    if (!out) return PAGE_UNAVAILABLE;
    fprintf(out, "{\"ok\":true,\"epoch\":\"%s\",\"capacity\":%u,\"total\":%u,"
                 "\"evicted\":%llu,\"gap\":false,",
            s->detail_epoch, s->detail_capacity, view->count, view->overwritten);
    if (!*cursor && !q->nids && !q->nclients) write_hours(out, s);
    /* Returning to the first page must not accidentally open a new view. */
    if (!*cursor && q->next)
        fprintf(out, "\"resume\":\"d%s:%llu:%llu:%llu:%llu\",", s->detail_epoch,
                view->serial, q->high, q->next, q->filter);
    fputs("\"rows\":[", out);
    unsigned written = 0;
    for (unsigned step = 0; q->next && step < PAGE_SCAN && written < q->limit; ++step) {
        const struct detail *d = &view->rows[q->next - view->first_seq];
        if (page_match(q, d)) {
            /* A row is under 1,536 bytes even with escaped quotes in every
             * text field, both IPv6 addresses and maximum-width counters. */
            long pos = ftell(out);
            if (pos < 0) { fclose(out); return PAGE_UNAVAILABLE; }
            if ((size_t)pos > PAGE_BYTES - 2048u) break;
            if (written++) fputc(',', out);
            write_detail(out, d, s->multiple, q->next);
        }
        if (q->ascending) q->next = q->next == q->high ? 0 : q->next + 1;
        else q->next = q->next == view->first_seq ? 0 : q->next - 1;
    }
    fprintf(out, "],\"next\":\"");
    if (q->next) fprintf(out, "%c%s:%llu:%llu:%llu:%llu", q->ascending ? 'a' : 'd',
                         s->detail_epoch, view->serial, q->high, q->next, q->filter);
    fprintf(out, "\"}\n");
    int ok = !ferror(out);
    if (fclose(out) || !ok) return PAGE_UNAVAILABLE;
    return b->reply;
}

/* Linux AF_UNIX/SOCK_SEQPACKET preserves message boundaries and authenticates
 * both ends without a client socket pathname or filesystem response files. */
static int page_peer(int fd)
{
    struct ucred cred;
    socklen_t len = sizeof(cred);
    return !getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &cred, &len) &&
           len == sizeof(cred) && cred.uid == geteuid();
}

static int page_authorized(const struct state *s)
{
    return !stopping && s->rows && s->detail_end > now_sec() &&
        access(s->path[3], F_OK) && errno == ENOENT &&
        access(s->path[5], F_OK) && errno == ENOENT;
}

static void page_serve(int fd, struct state *s)
{
    struct page_buffers *b = calloc(1, sizeof(*b));
    const char *reply = PAGE_UNAVAILABLE;
    /* A two-byte binary command cannot be submitted via --records-page.
     * Keep stop usable even if the full page buffer cannot be allocated. */
    char small[2], *request = b ? b->request : small;
    ssize_t n = recv(fd, request, b ? sizeof(b->request) : sizeof(small), MSG_DONTWAIT | MSG_TRUNC);
    if (n == 2 && !request[0]) {
        reply = http_diag_request(s, request[1], b ? b->reply : NULL, b ? sizeof(b->reply) : 0);
    } else if (b && n > 0) {
        reply = page_authorized(s) ? page_render(b, (size_t)n, s) : PAGE_EXPIRED;
        if (!page_authorized(s)) reply = PAGE_EXPIRED;
    }
    (void)send(fd, reply, strlen(reply), MSG_DONTWAIT | MSG_NOSIGNAL);
    if (b) { wipe(b, sizeof(*b)); free(b); }
}

static int page_client(const char *dir, const char *action)
{
    struct stat st;
    struct sockaddr_un addr = {0};
    addr.sun_family = AF_UNIX;
    int n = snprintf(addr.sun_path, sizeof(addr.sun_path), "%s/records.sock", dir);
    if (n < 0 || (size_t)n >= sizeof(addr.sun_path) ||
        lstat(dir, &st) || !S_ISDIR(st.st_mode) || st.st_uid != geteuid() || (st.st_mode & 0077) ||
        lstat(addr.sun_path, &st) || !S_ISSOCK(st.st_mode) ||
        st.st_uid != geteuid() || (st.st_mode & 0077)) return 1;

    char request[PAGE_REQUEST + 1];
    size_t len;
    if (action) {
        request[0] = 0;
        if (!strcmp(action, "start")) request[1] = 'S';
        else if (!strcmp(action, "stop")) request[1] = 'X';
        else if (!strcmp(action, "read")) request[1] = 'R';
        else { fputs(PAGE_INVALID, stdout); return 0; }
        len = 2;
    } else {
        len = fread(request, 1, sizeof(request), stdin);
        if (ferror(stdin) || !len || len > PAGE_REQUEST || memchr(request, 0, len)) {
            fputs(PAGE_INVALID, stdout);
            return 0;
        }
    }
    int fd = socket(AF_UNIX, SOCK_SEQPACKET | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    if (fd < 0) return 1;
    int rc = 1;
    struct pollfd wait = {fd, POLLIN, 0};
    if (!connect(fd, (struct sockaddr *)&addr, sizeof(addr)) && page_peer(fd) &&
        send(fd, request, len, MSG_NOSIGNAL) == (ssize_t)len &&
        poll(&wait, 1, 2000) > 0 && (wait.revents & POLLIN)) {
        char *reply = malloc(PAGE_BYTES);
        if (reply) {
            ssize_t size = recv(fd, reply, PAGE_BYTES, MSG_TRUNC);
            if (size > 0 && (size_t)size <= PAGE_BYTES &&
                fwrite(reply, 1, (size_t)size, stdout) == (size_t)size) rc = 0;
            wipe(reply, PAGE_BYTES);
            free(reply);
        }
    }
    close(fd);
    return rc;
}
#endif
