/* SPDX-License-Identifier: GPL-2.0-only */
#define _POSIX_C_SOURCE 200809L
#include "../engine/include/flowloom_fl.h"
#include "events.h"
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#ifndef _WIN32
#include <fcntl.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>
#else
#include <windows.h>
#include <direct.h>
#endif

#define MAX_ROWS 256u
#define MAX_DEVICES 128u
#define MAX_LEASES 256u
#define MAX_REASON 32u
#define MAX_LINE FLOWLOOM_EVENT_MAX_LINE
#define MAX_DETAIL 604800u
#define LEASE_SECONDS 60u
#define RATE_POINTS 60u
#define HEALTH_TIMEOUT 5u
#define DEFAULT_RULES "/usr/share/flowloom/services.flr"
#define DEFAULT_STATE "/var/run/flowloom"
#define VERSION "0.1.0"
#define BOOL(v) ((v) ? "true" : "false")
_Static_assert(FL_PREFIX == FLOWLOOM_MAX_HANDSHAKE && FL_FRAGMENTS < 16, "observer contract");

typedef ev_u64 u64;
struct profile { const char *name; unsigned flows, samples, archive_mib; };
static const struct profile profiles[] = {
    {"tiny", 1024, 32, 1}, {"small", 4096, 128, 2},
    {"medium", 8192, 256, 4}, {"large", 65536, 1024, 12}
};
struct tally { u64 flows, up, down; };
struct rate_point { u64 end_ms, up, down; };
struct rate_history {
    struct rate_point points[RATE_POINTS];
    u64 last_ms;
    unsigned next, count;
};
struct device { struct tally t; unsigned char addr[16], family; };
struct reason { u64 flows; char text[32]; };
/* Anonymous subcounts remain available when individual records are off. */
enum gap {
    UDP_443, UDP_53, UDP_OTHER, TCP_OTHER, MIDSTREAM, SEQ_UNVERIFIED,
    HTTP_DISABLED, NO_SYN_ACK, NO_CLIENT_DATA, NO_HOST, GAP_COUNT
};
static const char *const gap_names[] = {
    "udp_443", "udp_53", "udp_other", "tcp_other", "midstream", "seq_unverified",
    "http_disabled", "no_syn_ack", "no_client_data", "no_host"
};
_Static_assert(sizeof(gap_names) / sizeof(gap_names[0]) == GAP_COUNT, "gap labels");
struct sample {
    struct fl_handshake handshake;
    unsigned owner, copied;
};
struct flow {
    struct fl_key key;
    u64 cookie, born, up, down, first, touched;
    unsigned slot, device, service, ordinal, record, finalized, generation;
    const char *error;
};
struct detail {
    struct fl_key key;
    enum gap gap;
    u64 up, down, last, cookie, born;
    struct fl_result result;
};
struct lease { struct fl_key key; unsigned service; u64 expiry; };
struct state {
    const struct profile *profile;
    const char *iface, *dir, *output, *status, *sock, *rules_path, *input;
    int observe, learning, policy, http, healthy;
    u64 started, now, heartbeat, detail_end, health[E_FIELDS];
    u64 known, rejected, evicted, orphaned, last_record, overwritten, busy;
    unsigned generation, ndev, nreason, slot_hint, clients_attempted;
    int restored_detail;
    char device_epoch[40];
    struct fl_rules rules;
    struct flow *flows;
    struct sample *samples;
    struct tally *services, total;
    u64 unknown_up, unknown_down;
    struct rate_history rates;
    struct device devices[MAX_DEVICES];
    struct reason reasons[MAX_REASON];
    u64 gaps[GAP_COUNT];
    struct detail rows[MAX_ROWS];
    struct lease leases[MAX_LEASES];
    char path[8][PATH_MAX];
};
static volatile sig_atomic_t stopping;
static void interrupted(int sig) { (void)sig; stopping = 1; }
#ifndef _WIN32
static u64 monotonic_ns(void)
{
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t)) abort();
    return (u64)t.tv_sec * 1000000000u + (u64)t.tv_nsec;
}
#endif
static u64 now_ms(void)
{
#ifdef _WIN32
    return GetTickCount64();
#else
    return monotonic_ns() / 1000000u;
#endif
}
static u64 now_sec(void) { return now_ms() / 1000u; }
static u64 add(u64 a, u64 b) { return UINT64_MAX - a < b ? UINT64_MAX : a + b; }

/* The interval is bounded below and above by record_rates. Split the
 * product so a 64-bit byte delta never wraps during unit conversion. */
static u64 bytes_per_second(u64 delta, u64 ms)
{
    u64 whole = delta / ms;
    if (whole > UINT64_MAX / 1000u) return UINT64_MAX;
    return add(whole * 1000u, (delta % ms) * 1000u / ms);
}

/* Health counters cover all visible traffic. Never infer their timing from
 * replay speed, flow finalization, or wall-clock timestamps. A burst of
 * queued heartbeats can otherwise look like a spike on a one-second feed. */
static void record_rates(struct state *s, const u64 *current, u64 ms)
{
    struct rate_history *r = &s->rates;
    const u64 *last = s->health;
    u64 elapsed = ms > r->last_ms ? ms - r->last_ms : 0;
    if (!s->healthy || current[E_PID] != last[E_PID] ||
        elapsed < 500u || elapsed > HEALTH_TIMEOUT * 1000u ||
        current[E_UP] < last[E_UP] || current[E_DOWN] < last[E_DOWN] ||
        current[E_PACKETS] < last[E_PACKETS]) {
        r->next = r->count = 0;
    } else {
        struct rate_point *p = &r->points[r->next];
        p->end_ms = ms;
        p->up = bytes_per_second(current[E_UP] - last[E_UP], elapsed);
        p->down = bytes_per_second(current[E_DOWN] - last[E_DOWN], elapsed);
        r->next = (r->next + 1u) % RATE_POINTS;
        if (r->count < RATE_POINTS) ++r->count;
    }
    r->last_ms = ms;
}

static unsigned remaining(const struct state *s)
{ return s->detail_end > s->now ? (unsigned)(s->detail_end - s->now) : 0; }

static void clear_detail(struct state *s)
{
    memset(s->rows, 0, sizeof(s->rows));
    s->last_record = s->overwritten = s->detail_end = 0;
    ++s->generation;
}

/* A package upgrade replaces the daemon while its seven-day detail window is
 * still active.  The init script cannot hand the old heap to the new process,
 * so an administrator-created, owner-only TSV snapshot can be restored once.
 * It contains display data only and never re-enters the live flow table. */
static int restore_detail(struct state *s)
{
#ifndef _WIN32
    FILE *in = fopen(s->path[7], "rb");
    if (!in) return 1;
    char line[8192];
    unsigned long long saved = 0, seconds = 0, evicted = 0;
    unsigned count = 0;
    if (!fgets(line, sizeof(line), in) ||
        sscanf(line, "FLOWLOOM-RESTORE 1 %llu %llu %llu %u", &saved, &seconds,
               &evicted, &count) != 4 || count > MAX_ROWS) {
        fclose(in); return 0;
    }
    struct detail restored[MAX_ROWS];
    memset(restored, 0, sizeof(restored));
    for (unsigned i = 0; i < count; ++i) {
        if (!fgets(line, sizeof(line), in)) { fclose(in); return 0; }
        line[strcspn(line, "\r\n")] = 0;
        char *field[14] = {0}, *p = line;
        unsigned n = 0;
        while (p && n < 14) {
            field[n++] = p;
            char *sep = strchr(p, '\t');
            if (!sep) { p = NULL; break; }
            *sep = 0; p = sep + 1;
        }
        if (p || n != 14 || !field[0][0] || !field[1][0]) { fclose(in); return 0; }
        struct detail *d = &restored[i];
        d->key.family = strchr(field[0], ':') ? 6 : 4;
        int af = d->key.family == 4 ? AF_INET : AF_INET6;
        if (inet_pton(af, field[0], d->key.client) != 1 ||
            inet_pton(af, field[1], d->key.remote) != 1) { fclose(in); return 0; }
        d->key.proto = !strcmp(field[2], "udp") ? 17 : !strcmp(field[2], "tcp") ? 6 : 0;
        char *end = NULL; unsigned long v;
        v = strtoul(field[3], &end, 10); if (!d->key.proto || !end || *end || v > UINT16_MAX) { fclose(in); return 0; } d->key.sport = (uint16_t)v;
        v = strtoul(field[4], &end, 10); if (!end || *end || v > UINT16_MAX) { fclose(in); return 0; } d->key.port = (uint16_t)v;
        unsigned long long up = strtoull(field[5], &end, 10); if (!end || *end) { fclose(in); return 0; }
        unsigned long long down = strtoull(field[6], &end, 10); if (!end || *end) { fclose(in); return 0; }
        d->up = up; d->down = down;
        d->last = strtoull(field[7], &end, 10); if (!end || *end) { fclose(in); return 0; }
        unsigned long service_id = strtoul(field[8], &end, 10);
        if (!end || *end || service_id > UINT32_MAX) { fclose(in); return 0; }
        d->result.service_id = (uint32_t)service_id;
        snprintf(d->result.service, sizeof(d->result.service), "%s", field[9]);
        snprintf(d->result.reason, sizeof(d->result.reason), "%s", field[10]);
        snprintf(d->result.evidence, sizeof(d->result.evidence), "%s", field[12]);
        snprintf(d->result.host, sizeof(d->result.host), "%s", field[13]);
        d->gap = GAP_COUNT;
        for (unsigned j = 0; j < GAP_COUNT; ++j)
            if (!strcmp(field[11], gap_names[j])) { d->gap = (enum gap)j; break; }
    }
    fclose(in);
    time_t now = time(NULL);
    unsigned long long elapsed = now > (time_t)saved ? (unsigned long long)(now - (time_t)saved) : 0;
    if (elapsed >= seconds) { unlink(s->path[7]); return 1; }
    for (unsigned i = 0; i < count; ++i) s->rows[count - i - 1] = restored[i];
    s->last_record = count;
    s->overwritten = evicted;
    s->detail_end = s->now + (u64)(seconds - elapsed);
    s->restored_detail = 1;
    return 1;
#else
    (void)s;
    return 1;
#endif
}
static int duration(const char *buf, size_t n, u64 *seconds)
{
    const char *end = buf + n;
    if (end != buf && end[-1] == '\n') --end;
    if (end != buf && end[-1] == '\r') --end;
    return ev_uint(&buf, end, seconds) && buf == end && *seconds <= MAX_DETAIL;
}
static void release_sample(struct state *s, struct flow *f)
{
    if (f->slot) {
        struct sample *a = &s->samples[f->slot - 1];
        memset(a, 0, sizeof(*a));
        s->slot_hint = f->slot - 1;
        f->slot = 0;
    }
}

/* Bounded linear probing, with oldest-in-window eviction. Every match includes
 * the complete key and both generation fields, even on a hash collision. */
static struct flow *lookup(struct state *s, const struct ev_event *e)
{
    unsigned h = 2166136261u, mask = s->profile->flows - 1;
    const unsigned char *key = (const unsigned char *)&e->key;
    for (unsigned i = 0; i < sizeof(e->key); ++i) h = (h ^ key[i]) * 16777619u;
    h = (h ^ (unsigned)(e->value[E_COOKIE] >> 16)) * 16777619u;
    h ^= (unsigned)e->value[E_BORN];
    h ^= h >> 16;
    struct flow *old = NULL;
    for (unsigned i = 0; i < 32; ++i) {
        struct flow *f = &s->flows[(h + i) & mask];
        if (!f->cookie) { old = f; break; }
        if (f->cookie == e->value[E_COOKIE] && f->born == e->value[E_BORN] &&
            !memcmp(&f->key, &e->key, sizeof(f->key))) return f;
        if (!old || f->touched < old->touched) old = f;
    }
    if (e->kind == E_METER) { ++s->orphaned; return NULL; }
    if (old->cookie) { release_sample(s, old); ++s->evicted; }
    memset(old, 0, sizeof(*old));
    old->key = e->key;
    old->cookie = e->value[E_COOKIE];
    old->born = e->value[E_BORN];
    old->first = s->now;
    old->generation = s->generation;
    return old;
}

static void fragment(struct state *s, struct flow *f, const struct ev_event *e)
{
    if (f->finalized) { ++s->rejected; return; }
    if (f->error) return;
    unsigned bit = 1u << (e->value[E_ORDINAL] - 1);
    if (f->ordinal & bit) {
        f->error = "duplicate_ordinal";
        release_sample(s, f);
        return;
    }
    f->ordinal |= bit;
    if (!f->slot) {
        unsigned n = s->profile->samples;
        for (unsigned i = 0; i < n; ++i) {
            unsigned idx = (s->slot_hint + i) % n;
            if (!s->samples[idx].owner) {
                f->slot = idx + 1;
                s->samples[idx].owner = (unsigned)(f - s->flows) + 1;
                s->slot_hint = (idx + 1) % n;
                break;
            }
        }
        if (!f->slot) { ++s->busy; f->error = "budget"; return; }
    }
    struct sample *a = &s->samples[f->slot - 1];
    /* Check the physical copy budget even for offline events. The parser's
     * one bitmap handles retransmits, conflicting overlaps and missing bytes. */
    if (e->len > FL_COPY_LIMIT - a->copied) {
        f->error = "budget";
    } else {
        a->copied += e->len;
        int rc = fl_buffer(&s->rules, &a->handshake, (unsigned)e->value[E_OFFSET],
                           e->data, e->len, f->key.port, f->key.port == 80 ? FL_HTTP : FL_TLS);
        if (rc == FL_MORE) return;
        f->error = rc == FL_CONFLICT ? "overlap_conflict" : rc == FL_UNKNOWN ? "budget" : "malformed";
    }
    release_sample(s, f);
}

static const char *classify(struct state *s, struct flow *f, const struct ev_event *e,
                            struct fl_result *r, enum gap *gap)
{
    if (!s->observe) return "count_only";
    if (!s->rules.archive) return "no_rule";
    if (f->error) return f->error;
    unsigned flags = (unsigned)e->value[E_FLAGS];
    if (flags & (FL_LIMIT | FL_EXHAUSTED)) return "budget";
    if (flags & FL_LOST) return "truncated";
    if (flags & (FL_MIDSTREAM | FL_NO_COPY)) {
        *gap = flags & FL_MIDSTREAM ? MIDSTREAM : SEQ_UNVERIFIED;
        return "no_evidence";
    }
    if (f->ordinal != ((1u << e->value[E_ISSUED]) - 1u)) return "missing_fragment";
    const struct fl_key *k = &f->key;
    if (k->proto != 6 || (!e->value[E_ISSUED] && k->port == 853) || (k->port != 443 && k->port != 853 && k->port != 80)) {
        if (e->value[E_ISSUED]) return "unsupported";
        if (fl_endpoint(&s->rules, k->family, k->remote, k->proto, k->port, r) == FL_HIT) {
            r->learnable = 0;
            return NULL;
        }
        enum gap g = TCP_OTHER;
        if (k->proto == 17)
            g = k->port == 443 ? UDP_443 : k->port == 53 ? UDP_53 : UDP_OTHER;
        *gap = g;
        return "no_endpoint_rule";
    }
    if ((k->port == 80 && !s->http) || !f->slot ||
        (flags & (FL_SAMPLE | FL_ACKED)) != (FL_SAMPLE | FL_ACKED)) {
        *gap = k->port == 80 && !s->http ? HTTP_DISABLED :
               !(flags & FL_ACKED) ? NO_SYN_ACK : NO_CLIENT_DATA;
        return "no_evidence";
    }
    /* A valid prefix is provisional until the final ordinal check above.
     * Parse in place once. finalize() clears the slot immediately afterwards. */
    int rc = fl_finish(&s->rules, &s->samples[f->slot - 1].handshake, r);
    if (rc == FL_HIT && r->service_id) return NULL;
    if (rc < 0) return "malformed";
    if (!r->reason[0] || !strcmp(r->reason, "no_evidence")) {
        *gap = NO_HOST;
        return "no_evidence";
    }
    return r->reason;
}

static void learn(struct state *s, const struct flow *f, const struct fl_result *r)
{
    if (!s->learning || !s->observe || f->key.family != 4) return;
    /* The adapter has no VLAN field. A key shared across VLANs cannot be
     * represented safely. Disallow tagged traffic and compare both addresses. */
    int allowed = r->status == FL_HIT && r->learnable &&
                  f->key.vlan == FL_UNTAGGED && f->first + LEASE_SECONDS > s->now;
    struct lease *free_entry = NULL;
    for (unsigned i = 0; i < MAX_LEASES; ++i) {
        struct lease *l = &s->leases[i];
        if (l->expiry <= s->now) { if (!free_entry) free_entry = l; continue; }
        if (l->key.proto != f->key.proto || l->key.port != f->key.port ||
            memcmp(l->key.client, f->key.client, 16) ||
            memcmp(l->key.remote, f->key.remote, 16)) continue;
        if (!allowed || l->service != r->service_id ||
            l->key.ifindex != f->key.ifindex) l->service = 0;
        return;
    }
    if (!free_entry || f->key.proto != 6 || (f->key.port != 80 && f->key.port != 443 && f->key.port != 853)) return;
    free_entry->key = f->key;
    free_entry->service = allowed ? r->service_id : 0;
    free_entry->expiry = f->first + LEASE_SECONDS;
}

static unsigned device_index(struct state *s, const struct fl_key *k)
{
    for (unsigned i = 0; i < s->ndev; ++i)
        if (s->devices[i].family == k->family &&
            !memcmp(s->devices[i].addr, k->client, 16)) return i + 1;
    if (s->ndev == MAX_DEVICES) return 0;
    struct device *d = &s->devices[s->ndev++];
    d->family = k->family;
    memcpy(d->addr, k->client, 16);
    return s->ndev;
}
static unsigned service_index(const struct state *s, unsigned id)
{
    unsigned lo = 0, hi = s->rules.count;
    while (lo < hi) {
        struct fl_service item;
        unsigned mid = lo + (hi - lo) / 2;
        if (!fl_service_at(&s->rules, mid, &item)) return 0;
        if (item.service_id == id) return mid + 1;
        if (item.service_id < id) lo = mid + 1;
        else hi = mid;
    }
    return 0;
}
static void finalize(struct state *s, struct flow *f, const struct ev_event *e)
{
    struct fl_result result = {0};
    enum gap gap = GAP_COUNT;
    const char *reason = classify(s, f, e, &result, &gap);
    if (gap < GAP_COUNT) ++s->gaps[gap];
    release_sample(s, f);
    if (!reason && result.status == FL_HIT)
        f->service = service_index(s, result.service_id);
    if (f->service) {
        ++s->known;
        ++s->services[f->service - 1].flows;
        strcpy(result.reason, "none");
    } else {
        if (!reason) reason = "no_rule";
        if (reason != result.reason) snprintf(result.reason, sizeof(result.reason), "%s", reason);
        result.service_id = result.learnable = 0;
        result.service[0] = 0;
        unsigned i = 0;
        while (i < s->nreason && strcmp(s->reasons[i].text, result.reason)) ++i;
        if (i < MAX_REASON) {
            if (i == s->nreason) {
                ++s->nreason;
                memcpy(s->reasons[i].text, result.reason, sizeof(result.reason));
            }
            ++s->reasons[i].flows;
        }
    }
    f->device = device_index(s, &f->key);
    if (f->device) ++s->devices[f->device - 1].t.flows;
    ++s->total.flows;
    f->finalized = 1;
    learn(s, f, &result);
    if (remaining(s) && f->generation == s->generation) {
        unsigned idx = (unsigned)(s->last_record++ % MAX_ROWS);
        if (s->last_record > MAX_ROWS) ++s->overwritten;
        f->record = idx + 1;
        struct detail *d = &s->rows[idx];
        d->key = f->key;
        d->gap = gap;
        d->cookie = f->cookie;
        d->born = f->born;
        d->result = result;
        d->last = s->now;
    }
}
static void increment(struct tally *t, u64 up, u64 down)
{ t->up = add(t->up, up); t->down = add(t->down, down); }

static void ingest(struct state *s, const char *buf, size_t len)
{
    struct ev_event e;
    if (!ev_parse_event(buf, len, &e)) { ++s->rejected; return; }
    if (e.kind == E_HEALTH) {
        if (!s->input) record_rates(s, e.value, now_ms());
        if (s->healthy && s->health[E_PID] != e.value[E_PID]) {
            memset(s->leases, 0, sizeof(s->leases));
            for (unsigned i = 0; s->samples && i < s->profile->samples; ++i) {
                unsigned owner = s->samples[i].owner;
                if (owner) {
                    struct flow *f = &s->flows[owner - 1];
                    f->error = "truncated";
                    release_sample(s, f);
                }
            }
        }
        s->healthy = 1;
        s->heartbeat = s->now;
        memcpy(s->health, e.value, sizeof(s->health));
        return;
    }
    if (e.kind == E_FRAGMENT && (!s->observe || !s->rules.archive ||
        (e.key.port != 443 && e.key.port != 853 && (e.key.port != 80 || !s->http)))) return;
    struct flow *f = lookup(s, &e);
    if (!f) return;
    f->touched = s->now;
    if (e.kind == E_FRAGMENT) { fragment(s, f, &e); return; }
    if (!f->finalized) {
        if (e.kind != E_FINAL) { ++s->orphaned; return; }
        finalize(s, f, &e);
    }
    if (e.value[E_UP] < f->up || e.value[E_DOWN] < f->down) { ++s->rejected; return; }
    u64 up = e.value[E_UP] - f->up, down = e.value[E_DOWN] - f->down;
    increment(&s->total, up, down);
    if (f->device) increment(&s->devices[f->device - 1].t, up, down);
    if (f->service) increment(&s->services[f->service - 1], up, down);
    else {
        s->unknown_up = add(s->unknown_up, up);
        s->unknown_down = add(s->unknown_down, down);
    }
    f->up = e.value[E_UP];
    f->down = e.value[E_DOWN];
    if (f->record && remaining(s) && f->generation == s->generation) {
        struct detail *d = &s->rows[f->record - 1];
        if (d->cookie == f->cookie && d->born == f->born &&
            !memcmp(&d->key, &f->key, sizeof(f->key))) {
            d->up = f->up;
            d->down = f->down;
            d->last = (u64)time(NULL);
        }
    }
}
static void json(FILE *out, const char *s)
{
    fputc('"', out);
    for (; *s; ++s) {
        unsigned char c = (unsigned char)*s;
        if (c == '"' || c == '\\') fputc('\\', out);
        fputc(c < 32 ? ' ' : c, out);
    }
    fputc('"', out);
}
static const char *address(int family, const unsigned char *src, char *dst)
{ return inet_ntop(family == 4 ? AF_INET : AF_INET6, src, dst, INET6_ADDRSTRLEN) ? dst : ""; }
static void records(FILE *out, const struct state *s)
{
    fprintf(out, "{\"rows\":[");
    unsigned count = s->last_record > MAX_ROWS ? MAX_ROWS : (unsigned)s->last_record;
    for (unsigned i = 0; i < count && remaining(s); ++i) {
        const struct detail *d = &s->rows[(s->last_record - 1 - i) % MAX_ROWS];
        const struct fl_key *k = &d->key;
        const struct fl_result *r = &d->result;
        char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN];
        fprintf(out, "%s{\"client\":\"%s\",\"dst\":\"%s\",\"sport\":%u,\"port\":%u,"
                     "\"proto\":\"%s\",\"host\":", i ? "," : "",
                address(k->family, k->client, client), address(k->family, k->remote, dst),
                k->sport, k->port, k->proto == 6 ? "tcp" : "udp");
        json(out, r->host);
        fprintf(out, ",\"id\":%u,\"name\":", r->service_id);
        json(out, r->service);
        fprintf(out, ",\"reason\":"); json(out, r->reason);
        fprintf(out, ",\"gap\":"); json(out, d->gap < GAP_COUNT ? gap_names[d->gap] : "");
        fprintf(out, ",\"evidence\":"); json(out, *r->evidence ? r->evidence : "none");
        fprintf(out, ",\"flows\":1,\"up_bytes\":\"%llu\",\"down_bytes\":\"%llu\","
                     "\"last\":%llu}", d->up, d->down, d->last);
    }
    fprintf(out, "],\"evicted\":%llu}\n", s->overwritten);
}
static void catalog(FILE *out, const struct state *s)
{
    fprintf(out, "{\"services\":[");
    for (unsigned i = 0; i < s->rules.count; ++i) {
        struct fl_service item;
        fl_service_at(&s->rules, i, &item);
        fprintf(out, "%s{\"id\":%u,\"name\":", i ? "," : "", item.service_id);
        json(out, item.service);
        fprintf(out, ",\"category\":");
        json(out, item.category);
        fprintf(out, ",\"learnable\":%s}", BOOL(item.learnable));
    }
    fprintf(out, "]}\n");
}
static int online(const struct state *s)
{ return !s->input && !stopping && s->healthy && s->now - s->heartbeat <= HEALTH_TIMEOUT; }

static void rates(FILE *out, const struct state *s)
{
    const struct rate_history *r = &s->rates;
    unsigned count = online(s) ? r->count : 0;
    fprintf(out, "\"rates\":[");
    for (unsigned i = 0; i < count; ++i) {
        unsigned idx = (r->next + RATE_POINTS - count + i) % RATE_POINTS;
        const struct rate_point *p = &r->points[idx];
        fprintf(out, "%s[%llu,%llu,%llu]", i ? "," : "", r->last_ms - p->end_ms, p->up, p->down);
    }
    fprintf(out, "],");
}
static void leases(FILE *out, const struct state *s)
{
    if ((!s->input && !online(s)) || !s->learning || stopping) return;
    for (unsigned i = 0; i < MAX_LEASES; ++i) {
        const struct lease *l = &s->leases[i];
        if (!l->service || l->expiry <= s->now) continue;
        char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN];
        fprintf(out, "%s %s %s %u %u %llu\n", address(l->key.family, l->key.client, client),
                address(l->key.family, l->key.remote, dst), l->key.proto == 6 ? "tcp" : "udp",
                l->key.port, l->service, l->expiry - s->now);
    }
}
static void tally(FILE *out, const struct tally *t)
{
    fprintf(out, ",\"flows\":%llu,\"up_bytes\":\"%llu\",\"down_bytes\":\"%llu\"}",
            t->flows, t->up, t->down);
}
static void status(FILE *out, const struct state *s)
{
    const u64 *h = s->health;
    fprintf(out, "{\"online\":%s,\"version\":\"" VERSION "\",\"mode\":\"%s\",\"interface\":",
            BOOL(online(s)), s->observe ? "observe" : "count");
    json(out, s->iface);
    fprintf(out, ",\"profile\":\"%s\",\"uptime\":%llu,\"age\":%llu,\"detail_left\":%u,"
                 "\"learning\":%s,\"capabilities\":{\"policy\":%s},"
                 "\"rules\":{\"version\":%u,\"count\":%u},",
            s->profile->name, s->now - s->started, s->healthy ? s->now - s->heartbeat : 0,
            remaining(s), BOOL(s->learning && s->observe), BOOL(s->policy),
            s->rules.version, s->rules.rule_count);
    rates(out, s);
    fprintf(out, "\"stats\":{\"up_bytes\":\"%llu\",\"down_bytes\":\"%llu\","
                 "\"accounted_up_bytes\":\"%llu\",\"accounted_down_bytes\":\"%llu\","
                 "\"unknown_up_bytes\":\"%llu\",\"unknown_down_bytes\":\"%llu\","
                 "\"packets\":\"%llu\",\"flows\":%llu,\"known\":%llu,\"unknown\":%llu,"
                 "\"dropped\":%llu,\"evicted\":%llu,\"rejected\":%llu,"
                 "\"orphaned\":%llu,\"sample_full\":%llu},\"health\":{",
            s->healthy ? h[E_UP] : s->total.up, s->healthy ? h[E_DOWN] : s->total.down,
            s->total.up, s->total.down, s->unknown_up, s->unknown_down,
            h[E_PACKETS], s->total.flows, s->known, s->total.flows - s->known,
            add(h[E_DROPPED], s->rejected), s->evicted, s->rejected, s->orphaned, s->busy);
    for (unsigned i = E_TABLE_FULL; i < E_FIELDS; ++i)
        fprintf(out, "%s\"%s\":%llu", i == E_TABLE_FULL ? "" : ",", ev_field_names[i], h[i]);
    fprintf(out, "},\"services\":[");
    int seen = 0;
    for (unsigned i = 0; i < s->rules.count; ++i) {
        if (!s->services[i].flows) continue;
        struct fl_service item;
        fl_service_at(&s->rules, i, &item);
        fprintf(out, "%s{\"id\":%u,\"name\":", seen++ ? "," : "", item.service_id);
        json(out, item.service);
        tally(out, &s->services[i]);
    }
    fprintf(out, "],\"device_epoch\":\"%s\",\"devices\":[", s->device_epoch);
    for (unsigned i = 0; i < s->ndev; ++i) {
        fprintf(out, "%s{\"client\":\"device-%03u\"", i ? "," : "", i + 1);
        tally(out, &s->devices[i].t);
    }
    fprintf(out, "],\"reasons\":[");
    for (unsigned i = 0; i < s->nreason; ++i) {
        fprintf(out, "%s{\"reason\":", i ? "," : "");
        json(out, s->reasons[i].text);
        fprintf(out, ",\"flows\":%llu}", s->reasons[i].flows);
    }
    fprintf(out, "],\"gaps\":[");
    seen = 0;
    for (unsigned i = 0; i < GAP_COUNT; ++i) {
        if (s->gaps[i]) fprintf(out, "%s{\"reason\":\"%s\",\"flows\":%llu}",
                               seen++ ? "," : "", gap_names[i], s->gaps[i]);
    }
    fprintf(out, "]}\n");
}

typedef void (*writer)(FILE *, const struct state *);
static int publish(const struct state *s, const char *path, writer emit)
{
    char tmp[PATH_MAX + 32];
    if (strlen(path) >= PATH_MAX) return 0;
#ifdef _WIN32
    snprintf(tmp, sizeof(tmp), "%s.tmp", path);
    FILE *f = fopen(tmp, "wb");
#else
    snprintf(tmp, sizeof(tmp), "%s.tmp.XXXXXX", path);
    int fd = mkstemp(tmp);
    if (fd < 0) return 0;
    FILE *f = fdopen(fd, "wb");
    if (!f) { close(fd); unlink(tmp); return 0; }
#endif
    if (!f) return 0;
    emit(f, s);
    int ok = !ferror(f);
    if (fclose(f)) ok = 0;
#ifdef _WIN32
    if (ok) ok = MoveFileExA(tmp, path, MOVEFILE_REPLACE_EXISTING) != 0;
#else
    if (ok) ok = rename(tmp, path) == 0;
#endif
    if (!ok) remove(tmp);
    return ok;
}
static int snapshot(const struct state *s)
{
    int ok = publish(s, s->output, records);
    if (!ok && !remaining(s)) remove(s->output);
    if (!publish(s, s->path[2], leases)) { remove(s->path[2]); ok = 0; }
    return publish(s, s->status, status) && ok;
}
static int replay(struct state *s)
{
    FILE *in = !strcmp(s->input, "-") ? stdin : fopen(s->input, "rb");
    if (!in) { perror(s->input); return 0; }
    char buf[MAX_LINE];
    size_t len = 0;
    int c;
    while (!stopping && (c = fgetc(in)) != EOF) {
        if (c == '\n') {
            s->now = now_sec();
            if (s->detail_end && !remaining(s)) clear_detail(s);
            ingest(s, buf, len);
            len = 0;
        } else if (len < sizeof(buf)) buf[len++] = (char)c;
        else len = sizeof(buf) + 1;
    }
    if (len) ingest(s, buf, len);
    int ok = !ferror(in);
    if (in != stdin) fclose(in);
    return snapshot(s) && ok;
}

#ifndef _WIN32
static void clients(FILE *out, const struct state *s)
{
    fprintf(out, "run\t%s\t%s\n", s->device_epoch, s->iface);
    for (unsigned i = 0; i < s->ndev; ++i) {
        char ip[INET6_ADDRSTRLEN];
        const struct device *d = &s->devices[i];
        fprintf(out, "device-%03u\t%s\n", i + 1, address(d->family, d->addr, ip));
    }
}
static void publish_clients(struct state *s)
{
    /* Device IDs are append-only for this run. Batch new addresses at the
     * next snapshot and retry a failed write only when the set grows. */
    s->clients_attempted = s->ndev;
    if (!publish(s, s->path[6], clients)) {
        unlink(s->path[6]);
        fprintf(stderr, "flowloomd: private device mapping unavailable\n");
    }
}
static void request(struct state *s)
{
    /* Claim one complete file before reading. A concurrent stop must remain
     * queued even if it arrives while we are reading an older start. */
    const char *path = s->path[5];
    if (rename(s->path[3], path)) return;
    char buf[24];
    u64 seconds;
    int fd = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) return;
    struct stat st;
    ssize_t n = -1;
    if (!fstat(fd, &st) && S_ISREG(st.st_mode) && st.st_uid == geteuid() &&
        st.st_size > 0 && st.st_size < (off_t)sizeof(buf))
        n = read(fd, buf, sizeof(buf));
    close(fd);
    if (n <= 0 || n != st.st_size || !duration(buf, (size_t)n, &seconds)) return;
    if (!seconds || !remaining(s)) clear_detail(s);
    if (seconds) s->detail_end = s->now + seconds;
}
static int tick(struct state *s)
{
    if (s->detail_end && !remaining(s)) clear_detail(s);
    request(s);
    for (unsigned i = 0; s->samples && i < s->profile->samples; ++i) {
        unsigned owner = s->samples[i].owner;
        if (!owner) continue;
        struct flow *f = &s->flows[owner - 1];
        if (s->now - f->first >= 4) {
            f->error = "truncated";
            release_sample(s, f);
        }
    }
    for (unsigned i = 0; i < MAX_LEASES; ++i) {
        struct lease *l = &s->leases[i];
        if (l->expiry && (l->expiry <= s->now || (s->healthy && !online(s))))
            memset(l, 0, sizeof(*l));
    }
    if (s->ndev != s->clients_attempted) publish_clients(s);
    int ok = snapshot(s);
    /* Keep the RPC read barrier until the rows and status agree. */
    if (ok) unlink(s->path[5]);
    return ok;
}
static int bind_socket(const char *path)
{
    struct sockaddr_un a = {0};
    a.sun_family = AF_UNIX;
    if (!*path || strlen(path) >= sizeof(a.sun_path)) { errno = ENAMETOOLONG; return -1; }
    memcpy(a.sun_path, path, strlen(path) + 1);
    int fd = socket(AF_UNIX, SOCK_DGRAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (fd < 0) return -1;
    struct stat st;
    if (lstat(path, &st) == 0) {
        if (!S_ISSOCK(st.st_mode) || st.st_uid != geteuid() ||
            connect(fd, (struct sockaddr *)&a, sizeof(a)) == 0 ||
            errno != ECONNREFUSED || unlink(path)) {
            close(fd);
            errno = EADDRINUSE;
            return -1;
        }
    } else if (errno != ENOENT) { close(fd); return -1; }
    if (bind(fd, (struct sockaddr *)&a, sizeof(a))) { close(fd); return -1; }
    if (chmod(path, 0600)) { close(fd); unlink(path); return -1; }
    return fd;
}
static int serve(struct state *s)
{
    int fd = bind_socket(s->sock);
    if (fd < 0) { perror(s->sock); return 0; }
    unlink(s->path[3]);
    snprintf(s->device_epoch, sizeof(s->device_epoch), "%llu-%ld", monotonic_ns(), (long)getpid());
    publish_clients(s);
    int ok = publish(s, s->path[1], catalog) && snapshot(s);
    if (ok && s->restored_detail) { unlink(s->path[7]); s->restored_detail = 0; }
    if (ok) unlink(s->path[5]);
    struct pollfd wait = {fd, POLLIN, 0};
    char line[MAX_LINE + 1];
    while (ok && !stopping) {
        int rc = poll(&wait, 1, 200);
        if (rc < 0 && errno == EINTR) continue;
        if (rc < 0 || (wait.revents & (POLLERR | POLLNVAL | POLLHUP))) { ok = 0; break; }
        u64 now = now_sec();
        if (s->now != now) {
            s->now = now;
            if (!tick(s)) { ok = 0; break; }
        }
        if (rc > 0) {
            for (unsigned i = 0; i < 64; ++i) {
                ssize_t n = recv(fd, line, sizeof(line), 0);
                if (n < 0) {
                    if (errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) ok = 0;
                    break;
                }
                ingest(s, line, (size_t)n);
            }
        }
    }
    stopping = 1;
    clear_detail(s);
    unlink(s->path[6]);
    s->device_epoch[0] = 0;
    if (!snapshot(s)) ok = 0;
    unlink(s->sock);
    close(fd);
    return ok;
}
#endif

static int configure(struct state *s, int argc, char **argv)
{
    s->profile = &profiles[1];
    s->iface = "br-lan";
    s->observe = 1;
    s->rules_path = DEFAULT_RULES;
    s->dir = DEFAULT_STATE;
    u64 seconds = 0;
    for (int i = 1; i < argc; ++i) {
        const char *arg = argv[i];
        if (!strcmp(arg, "--learning")) { s->learning = 1; continue; }
        if (!strcmp(arg, "--policy")) { s->policy = 1; continue; }
        if (!strcmp(arg, "--http")) { s->http = 1; continue; }
        if (i + 1 == argc || !argv[i+1][0]) return 0;
        const char *v = argv[++i];
        if (!strcmp(arg, "--rules")) s->rules_path = v;
        else if (!strcmp(arg, "--state-dir")) s->dir = v;
        else if (!strcmp(arg, "--socket")) s->sock = v;
        else if (!strcmp(arg, "--input")) s->input = v;
        else if (!strcmp(arg, "--status")) s->status = v;
        else if (!strcmp(arg, "--output")) s->output = v;
        else if (!strcmp(arg, "--interface")) {
            if (strlen(v) > 15 || v[0] == '-' || !strcmp(v, ".") || !strcmp(v, "..") ||
                strspn(v, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.-") != strlen(v)) return 0;
            s->iface = v;
        } else if (!strcmp(arg, "--mode")) {
            s->observe = !strcmp(v, "observe");
            if (!s->observe && strcmp(v, "count")) return 0;
        } else if (!strcmp(arg, "--profile")) {
            unsigned j = 0;
            while (j < sizeof(profiles) / sizeof(profiles[0]) && strcmp(v, profiles[j].name)) ++j;
            if (j == sizeof(profiles) / sizeof(profiles[0])) return 0;
            s->profile = &profiles[j];
        } else if (!strcmp(arg, "--detail-seconds")) {
            if (!duration(v, strlen(v), &seconds)) return 0;
        } else return 0;
    }
    if ((s->input && s->sock) || (!s->input && (seconds || s->output || s->status))) return 0;
    if (seconds) s->detail_end = s->now + seconds;
    static const char *const names[] = {"records.json","catalog.json","learn.txt","detail.request","status.json",
                                        "detail.processing","clients.tsv","detail.restore"};
    if (strlen(s->dir) > PATH_MAX - 32) return 0;
    _Static_assert(sizeof(names) / sizeof(names[0]) == sizeof(s->path) / sizeof(s->path[0]), "snapshot paths");
    for (unsigned i = 0; i < sizeof(names) / sizeof(names[0]); ++i)
        snprintf(s->path[i], PATH_MAX, "%s/%s", s->dir, names[i]);
    if (!s->output) s->output = s->path[0];
    if (!s->status) s->status = s->path[4];
    if (!s->sock) {
        static char socket_path[PATH_MAX];
        snprintf(socket_path, sizeof(socket_path), "%s/events.sock", s->dir);
        s->sock = socket_path;
    }
    return 1;
}
static int prepare_directory(const char *path)
{
#ifdef _WIN32
    return _mkdir(path) == 0 || errno == EEXIST;
#else
    struct stat st;
    if (mkdir(path, 0700) && errno != EEXIST) return 0;
    return !lstat(path, &st) && S_ISDIR(st.st_mode) && st.st_uid == geteuid() && !(st.st_mode & 0077);
#endif
}
int main(int argc, char **argv)
{
    struct state *s = calloc(1, sizeof(*s));
    if (!s) return 1;
    s->started = s->now = now_sec();
    if (!configure(s, argc, argv)) {
        fprintf(stderr, "usage: %s [--rules FILE] [--state-dir DIR] [--socket FILE | --input FILE|-] "
                "[--interface NAME] [--profile tiny|small|medium|large] [--mode observe|count] "
                "[--learning] [--policy] [--http]\n"
                "replay only: [--detail-seconds 0..604800] [--output FILE] [--status FILE]\n", argv[0]);
        free(s);
        return argc == 2 && !strcmp(argv[1], "--help") ? 0 : 2;
    }
#ifndef _WIN32
    umask(0077);
#endif
    if (!prepare_directory(s->dir)) {
        fprintf(stderr, "flowloomd: need an owner-only state directory: %s\n", s->dir);
        free(s);
        return 1;
    }
    signal(SIGTERM, interrupted);
    signal(SIGINT, interrupted);
    if (!fl_rules_open(&s->rules, s->rules_path, (size_t)s->profile->archive_mib << 20))
        fprintf(stderr, "flowloomd: unavailable rules, identification disabled\n");
    s->flows = calloc(s->profile->flows, sizeof(*s->flows));
    if (s->observe) s->samples = calloc(s->profile->samples, sizeof(*s->samples));
    s->services = calloc(s->rules.count + 1, sizeof(*s->services));
    int ok = s->flows && (!s->observe || s->samples) && s->services;
    if (ok) ok = restore_detail(s);
    if (ok && s->input) {
        ok = publish(s, s->path[1], catalog) && replay(s);
        if (ok && s->restored_detail) { unlink(s->path[7]); s->restored_detail = 0; }
    }
    else if (ok) {
#ifdef _WIN32
        fprintf(stderr, "flowloomd: use --input for Windows replay\n");
        ok = 0;
#else
        ok = serve(s);
#endif
    }
    free(s->flows);
    free(s->samples);
    free(s->services);
    fl_rules_close(&s->rules);
    free(s);
    return ok ? 0 : 1;
}
