/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#define _POSIX_C_SOURCE 200809L
#include "../engine/include/flowloom_fl.h"
#include "events.h"
#include "../observer/interfaces.h"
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

#define LEGACY_ROWS 256u
#define MAX_DEVICES 128u
#define MAX_LEASES 256u
#define MAX_REASON 32u
#define TAILSCALE_SERVICE_ID 1005u
#define MAX_LINE FLOWLOOM_EVENT_MAX_LINE
#define MAX_DETAIL 604800u
#define PAGE_VIEWS 3u
#define HOUR_BUCKETS 168u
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
struct hour_bucket { u64 hour; struct tally known, unknown; };
struct rate_point { u64 end_ms, up, down; };
struct rate_history {
    struct rate_point points[RATE_POINTS];
    u64 last_ms;
    unsigned next, count;
};
struct device { struct tally t; unsigned ifindex; unsigned char addr[16], family; };
struct reason { struct tally t; char text[32]; };
/* Anonymous subcounts remain available when individual records are off. */
enum gap {
    UDP_443, UDP_53, UDP_OTHER, TCP_OTHER, MIDSTREAM, SEQ_UNVERIFIED,
    HTTP_DISABLED, NO_SYN_ACK, NO_CLIENT_DATA, NO_HOST, STUN_BINDING, TURN_CONTROL,
    GAP_COUNT
};
static const char *const gap_names[] = {
    "udp_443", "udp_53", "udp_other", "tcp_other", "midstream", "seq_unverified",
    "http_disabled", "no_syn_ack", "no_client_data", "no_host", "stun_binding", "turn_control"
};
_Static_assert(sizeof(gap_names) / sizeof(gap_names[0]) == GAP_COUNT, "gap labels");
/* Protocol hints are independent of application attribution.  A port hint
 * never changes service_id or the known/unknown denominator. */
enum protocol_kind {
    PROTO_NONE, PROTO_STUN_BINDING, PROTO_TURN_CONTROL, PROTO_DNS, PROTO_QUIC,
    PROTO_DOT, PROTO_UDP_41641, PROTO_SSDP, PROTO_SYNCTHING_DISCOVERY,
    PROTO_TAILSCALE_DISCO, PROTOCOL_COUNT
};
struct protocol_info { const char *id, *label, *confidence; };
static const struct protocol_info protocol_info[] = {
    [PROTO_NONE] = {"", "", ""},
    [PROTO_STUN_BINDING] = {"stun_binding", "STUN Binding 请求", "header"},
    [PROTO_TURN_CONTROL] = {"turn_control", "TURN 控制请求", "header"},
    [PROTO_DNS] = {"dns", "疑似 DNS", "port_hint"},
    [PROTO_QUIC] = {"quic", "疑似 QUIC", "port_hint"},
    [PROTO_DOT] = {"dot", "疑似 DoT", "port_hint"},
    [PROTO_UDP_41641] = {"udp_41641", "UDP/41641 提示", "port_hint"},
    [PROTO_SSDP] = {"ssdp", "SSDP 发现", "address_port"},
    [PROTO_SYNCTHING_DISCOVERY] = {"syncthing_discovery", "Syncthing 本地发现", "address_port"},
    [PROTO_TAILSCALE_DISCO] = {"tailscale_disco", "Tailscale 发现", "header"}
};
_Static_assert(sizeof(protocol_info) / sizeof(protocol_info[0]) == PROTOCOL_COUNT,
               "protocol labels");

static enum protocol_kind protocol_for(const struct fl_key *k, unsigned request)
{
    static const unsigned char ssdp4[] = {239, 255, 255, 250};
    static const unsigned char ssdp6[16] = {0xff, 0x02, [15] = 0x0c};
    static const unsigned char site6[16] = {0xff, 0x05, [15] = 0x0c};
    static const unsigned char broadcast[] = {255, 255, 255, 255};
    static const unsigned char discovery6[16] = {0xff, 0x12, [14] = 0x83, 0x84};
    const unsigned char *dst = k->remote;
    if (k->proto != 17) return k->proto == 6 && k->port == 853 ? PROTO_DOT : PROTO_NONE;
    if (request == FL_TAILSCALE_DISCO && fl_disco_ports(k)) return PROTO_TAILSCALE_DISCO;
    switch (k->port) {
    case FL_STUN_PORT:
        if (request == FL_STUN_BINDING || request == FL_STUN_TAILSCALE_BINDING)
            return PROTO_STUN_BINDING;
        if (request == FL_TURN_CONTROL) return PROTO_TURN_CONTROL;
        break;
    case 53: return PROTO_DNS;
    case 443: return PROTO_QUIC;
    case FL_DISCO_PORT: return PROTO_UDP_41641;
    case 1900:
        if (k->family == 4 ? !memcmp(dst, ssdp4, 4) :
            !memcmp(dst, ssdp6, 16) || !memcmp(dst, site6, 16)) return PROTO_SSDP;
        break;
    case 21027:
        /* A directed IPv4 broadcast is ambiguous without a subnet mask. */
        if (k->family == 4 ? !memcmp(dst, broadcast, 4) : !memcmp(dst, discovery6, 16))
            return PROTO_SYNCTHING_DISCOVERY;
        break;
    }
    return PROTO_NONE;
}
struct sample {
    struct fl_handshake handshake;
    unsigned owner, copied;
};
struct flow {
    struct fl_key key;
    u64 cookie, born, up, down, first, touched, record;
    unsigned slot, device, service, ordinal, generation;
    /* These indices share the space previously used by one unsigned flag. */
    unsigned char finalized, reason_index, gap_index, protocol_index;
    const char *error;
};
_Static_assert(MAX_REASON <= UINT8_MAX && GAP_COUNT <= UINT8_MAX &&
               PROTOCOL_COUNT <= UINT8_MAX, "anonymous counter indices");
struct detail {
    struct fl_key key;
    unsigned char gap, protocol_index;
    u64 up, down, last, cookie, born;
    struct fl_result result;
};
/* A small set of owner-only in-memory browse views.  Each view is immutable
 * after it is published, so a second tab or an export can keep its cursor
 * while new flow records continue to arrive in L0.  A new request may evict
 * the least recently used view when all slots are occupied. */
struct page_view {
    struct detail *rows;
    unsigned count;
    u64 first_seq, high_seq, overwritten, serial, last_used, revision, priority;
    int reading;
};
struct lease { struct fl_key key; unsigned service; u64 expiry; };
struct state {
    const struct profile *profile;
    const char *iface, *dir, *output, *status, *sock, *rules_path, *input;
    int observe, learning, policy, http, healthy, multiple;
    u64 started, now, heartbeat, detail_end, health[E_FIELDS];
    u64 known, rejected, evicted, orphaned, last_record, overwritten, busy;
    unsigned generation, ndev, nreason, slot_hint, clients_attempted;
    int restored_detail;
    char device_epoch[40];
    struct fl_rules rules;
    u64 rules_generation;
    const char *reload_error;
    struct flow *flows;
    struct sample *samples;
    struct tally *services, total;
    u64 unknown_up, unknown_down;
    u64 fragments_absent, fragments_mismatched, fragments_endpoint;
    struct rate_history rates;
    struct device devices[MAX_DEVICES];
    struct reason reasons[MAX_REASON];
    struct tally gaps[GAP_COUNT];
    struct tally protocols[PROTOCOL_COUNT];
    struct detail *rows;
    struct history *history;
    unsigned detail_capacity, detail_requested;
    u64 next_memory_check, replay_seconds;
    int detail_dirty, detail_paging;
    const char *detail_error;
    char detail_epoch[64];
    /* Bounded L1 browse views.  L2 aggregates are independent of these rows. */
    struct page_view pages[PAGE_VIEWS];
    u64 page_serial, page_tick, detail_revision;
    struct hour_bucket hours[HOUR_BUCKETS];
    u64 hour_last;
    struct lease leases[MAX_LEASES];
#ifndef _WIN32
    struct http_diag *diag;
    struct trace_diag *trace;
#endif
    char path[9][PATH_MAX];
};
static volatile sig_atomic_t stopping;
static void interrupted(int sig) { (void)sig; stopping = 1; }
#ifndef _WIN32
static volatile sig_atomic_t reload_requested;
static void request_reload(int sig) { (void)sig; reload_requested = 1; }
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

#include "l0.h"

/* A package upgrade replaces the daemon while its seven-day detail window is
 * still active.  The init script cannot hand the old heap to the new process,
 * so an administrator-created, owner-only TSV snapshot can be restored once.
 * It contains display data only and never re-enters the live flow table. */
#ifndef _WIN32
static int decimal(const char *p, u64 *n)
{
    const char *end = p + strlen(p);
    return ev_uint(&p, end, n) && p == end;
}

static int restore_row(char *line, struct detail *d, int observe)
{
    char *field[14];
    char *p = line;
    line[strcspn(line, "\r\n")] = 0;
    for (unsigned i = 0; i < 14; ++i) {
        field[i] = p;
        char *sep = strchr(p, '\t');
        if (!sep) { if (i != 13) return 0; break; }
        if (i == 13) return 0;
        *sep = 0;
        p = sep + 1;
    }
    d->key.family = strchr(field[0], ':') ? 6 : 4;
    int af = d->key.family == 4 ? AF_INET : AF_INET6;
    d->key.proto = !strcmp(field[2], "udp") ? 17 : !strcmp(field[2], "tcp") ? 6 : 0;
    u64 sport, port, id;
    if (!d->key.proto || inet_pton(af, field[0], d->key.client) != 1 ||
        inet_pton(af, field[1], d->key.remote) != 1 ||
        !decimal(field[3], &sport) || !sport || sport > UINT16_MAX ||
        !decimal(field[4], &port) || !port || port > UINT16_MAX ||
        !decimal(field[5], &d->up) || !decimal(field[6], &d->down) ||
        !decimal(field[7], &d->last) || !decimal(field[8], &id) || id > UINT32_MAX ||
        strlen(field[9]) >= sizeof(d->result.service) ||
        strlen(field[10]) >= sizeof(d->result.reason) ||
        strlen(field[12]) >= sizeof(d->result.evidence) ||
        strlen(field[13]) >= sizeof(d->result.host)) return 0;
    d->key.sport = (fl_u16)sport;
    d->key.port = (fl_u16)port;
    d->result.service_id = (uint32_t)id;
    strcpy(d->result.service, field[9]);
    strcpy(d->result.reason, field[10]);
    strcpy(d->result.evidence, field[12]);
    strcpy(d->result.host, field[13]);
    d->gap = GAP_COUNT;
    for (unsigned j = 0; j < GAP_COUNT; ++j)
        if (!strcmp(field[11], gap_names[j])) { d->gap = (enum gap)j; break; }
    /* Legacy snapshots carry generic STUN evidence in the gap field.
     * A restored application signature must also match its tuple. */
    unsigned request = d->gap == STUN_BINDING ? FL_STUN_BINDING :
                       d->gap == TURN_CONTROL ? FL_TURN_CONTROL : FL_STUN_NONE;
    if (d->result.service_id == TAILSCALE_SERVICE_ID && !strcmp(d->result.reason, "none") &&
        d->gap == GAP_COUNT && !d->result.host[0]) {
        if (!strcmp(d->result.evidence, "stun_software")) request = FL_STUN_TAILSCALE_BINDING;
        else if (!strcmp(d->result.evidence, "disco_magic")) request = FL_TAILSCALE_DISCO;
    }
    d->protocol_index = observe && strcmp(d->result.reason, "count_only") ?
                        protocol_for(&d->key, fl_udp_evidence(&d->key, 0, request)) : PROTO_NONE;
    return 1;
}

static int read_restore(struct state *s, FILE *in)
{
    /* The v1 snapshot has no interface identifier. */
    if (s->multiple) return 0;
    char line[1024];
    const char *head = "FLOWLOOM-RESTORE 1 ";
    if (!fgets(line, sizeof(line), in) || strncmp(line, head, strlen(head))) return 0;
    const char *p = line + strlen(head), *end = line + strcspn(line, "\r\n");
    u64 saved, seconds, evicted, count;
    if (!ev_uint(&p, end, &saved) || p == end || *p++ != ' ' ||
        !ev_uint(&p, end, &seconds) || p == end || *p++ != ' ' ||
        !ev_uint(&p, end, &evicted) || p == end || *p++ != ' ' ||
        !ev_uint(&p, end, &count) || p != end || count > MAX_DETAIL_ROWS ||
        seconds > MAX_DETAIL) return 0;
    time_t now = time(NULL);
    if (now < 0 || saved > (u64)now || (u64)now - saved >= seconds ||
        !start_detail(s, seconds - ((u64)now - saved))) return 0;
    /* TSV is newest first. Restore in place, retaining the newest prefix if
     * this router can no longer accommodate the whole previous allocation. */
    unsigned keep = count > s->detail_capacity ? s->detail_capacity : (unsigned)count;
    s->last_record = keep;
    s->overwritten = add(evicted, count - keep);
    for (unsigned i = 0; i < count; ++i) {
        if (!fgets(line, sizeof(line), in) || !strchr(line, '\n')) return 0;
        struct detail discard = {0};
        if (!restore_row(line, i < keep ? &s->rows[keep - 1u - i] : &discard, s->observe)) return 0;
    }
    /* Snapshots have no per-hour deltas, nor the original start time.
     * Only their L0 coverage metadata can be carried across the restart. */
    struct history *h = s->history;
    for (unsigned i = 0; h && i < keep; ++i) {
        u64 stamp = s->rows[i].last;
        if (!stamp || stamp > (u64)now) continue;
        if (!h->restore_min || stamp < h->restore_min) h->restore_min = stamp;
        if (stamp >= h->detail_end) h->detail_end = stamp + 1u;
        h->started[i] = stamp;
        h->restored = keep;
    }
    return fgetc(in) == EOF && !ferror(in);
}

static void restore_detail(struct state *s)
{
    const char *path = s->path[7];
    int fd = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) { if (errno == ELOOP) unlink(path); return; }
    struct stat st;
    FILE *in = NULL;
    if (!fstat(fd, &st) && S_ISREG(st.st_mode) && st.st_uid == geteuid() &&
        !(st.st_mode & 0077) && st.st_nlink == 1 && access(s->path[3], F_OK) &&
        access(s->path[5], F_OK)) in = fdopen(fd, "rb");
    s->restored_detail = in && read_restore(s, in);
    if (in) fclose(in);
    else close(fd);
    if (!s->restored_detail) {
        if (s->rows) clear_detail(s);
        unlink(path);
    }
}
#endif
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

/* The public WeGame installers also live on shared Tencent hosts. Use only
 * a validated first HTTP request. Never export the path or learn a route
 * from it, and never infer a TLS path from another connection. */
static int wegame_installer(const struct fl_rules *rules, const struct flowloom_engine *h,
                            struct fl_result *r)
{
    if (rules->version < 19 || strcmp(r->evidence, "http_host")) return 0;
    const unsigned char *p = h->bytes, *end = p + h->max_end;
    if (end - p < 5 || memcmp(p, "GET /", 5)) return 0;
    p += 4;
    const char *prefix, *suffix;
    int mac = !strcmp(r->host, "down.qq.com");
    if (!strcmp(r->host, "dldir1.qq.com")) {
        prefix = "/tgc/wegame/miniloader/WeGameMiniLoader.";
        suffix = ".exe";
    } else if (mac) {
        prefix = "/wg/wegamemac/distribution/";
        suffix = ".dmg";
    } else return 0;
    size_t n = strlen(prefix);
    if ((size_t)(end - p) <= n + 4 || memcmp(p, prefix, n)) return 0;
    p += n;
    const unsigned char *q = p;
    for (; q < end && *q != '?' && *q != ' '; ++q) {
        if ((*q >= 'a' && *q <= 'z') || (*q >= 'A' && *q <= 'Z') ||
            (*q >= '0' && *q <= '9') || *q == '-' || *q == '_') continue;
        if (*q == '.' && q > p && q[-1] != '.' && q[-1] != '/') continue;
        if (mac && *q == '/' && q > p && q[-1] != '/' && q[-1] != '.') continue;
        return 0;
    }
    struct fl_service item;
    if (q == end || q - p <= 4 || memcmp(q - 4, suffix, 4) ||
        !fl_service_by_id(rules, 5002, &item) || strcmp(item.service, "WeGame 下载")) return 0;
    r->service_id = item.service_id;
    strcpy(r->service, item.service);
    strcpy(r->category, item.category);
    r->status = FL_HIT;
    r->learnable = 0;
    return 1;
}

static const char *classify(struct state *s, struct flow *f, const struct ev_event *e,
                            struct fl_result *r, enum gap *gap)
{
    if (!s->observe) return "count_only";
    if (!s->rules.archive) return "no_rule";
    if (f->error) return f->error;
    unsigned flags = (unsigned)e->value[E_FLAGS];
    const struct fl_key *k = &f->key;
    if (flags & (FL_LIMIT | FL_EXHAUSTED)) return "budget";
    if (flags & FL_LOST) return "truncated";
    if (flags & (FL_MIDSTREAM | FL_NO_COPY)) {
        /* An exact endpoint can identify a service even if its connection
         * started before observation. Reject mixed flags or partial samples. */
        if (k->proto == 6 && (k->port == 53 || k->port == 443 || k->port == 853) &&
            (flags & ~FL_CLOSED) == FL_MIDSTREAM &&
            !e->value[E_ISSUED] && !f->ordinal && !f->slot &&
            fl_endpoint(&s->rules, k->family, k->remote, k->proto, k->port, r) == FL_HIT)
            return NULL;
        *gap = flags & FL_MIDSTREAM ? MIDSTREAM : SEQ_UNVERIFIED;
        return "no_evidence";
    }
    unsigned sample = flags & ~FL_CLOSED;
    int tls = k->proto == 6 && (k->port == 443 || k->port == 853);
    if (f->ordinal != ((1u << e->value[E_ISSUED]) - 1u)) {
        /* An issued prefix can be lost after the kernel reserves its
         * ordinal. Record this separately even on a successful endpoint
         * match. Never ignore a partial or conflicting handshake. */
        if (!f->ordinal && !f->slot) {
            ++s->fragments_absent;
            if (tls && sample == (FL_SAMPLE | FL_ACKED) &&
                fl_endpoint(&s->rules, k->family, k->remote, k->proto, k->port, r) == FL_HIT) {
                ++s->fragments_endpoint;
                return NULL;
            }
        } else ++s->fragments_mismatched;
        return "missing_fragment";
    }
    /* Never short-circuit a pending handshake. Check the exact TLS endpoint
     * only on final, with no issued data and no contradictory signal. Keep
     * the normal 443 gap for unlisted addresses, including on older FLRs. */
    if (tls && k->port == 443 && !f->slot && !f->ordinal &&
        (!sample || sample == FL_SAMPLE || sample == (FL_SAMPLE | FL_ACKED)) &&
        fl_endpoint(&s->rules, k->family, k->remote, k->proto, k->port, r) == FL_HIT)
        return NULL;
    if (k->proto != 6 || (!e->value[E_ISSUED] && k->port == 853) || (k->port != 443 && k->port != 853 && k->port != 80)) {
        if (e->value[E_ISSUED]) return "unsupported";
        if (e->udp_kind == FL_STUN_TAILSCALE_BINDING || e->udp_kind == FL_TAILSCALE_DISCO) {
            struct fl_service item;
            /* A custom catalogue may omit or reassign this service ID.
             * Never learn a reusable address from a discovery datagram. */
            if (fl_service_by_id(&s->rules, TAILSCALE_SERVICE_ID, &item) &&
                !strcmp(item.service, "Tailscale")) {
                r->service_id = item.service_id;
                strcpy(r->service, item.service);
                strcpy(r->category, item.category);
                strcpy(r->evidence, e->udp_kind == FL_TAILSCALE_DISCO ? "disco_magic" : "stun_software");
                r->status = FL_HIT;
                r->learnable = 0;
                return NULL;
            }
        }
        if (fl_endpoint(&s->rules, k->family, k->remote, k->proto, k->port, r) == FL_HIT) {
            r->learnable = 0;
            return NULL;
        }
        enum gap g = TCP_OTHER;
        if (k->proto == 17) {
            g = k->port == 443 ? UDP_443 : k->port == 53 ? UDP_53 : UDP_OTHER;
            if (e->udp_kind == FL_STUN_BINDING || e->udp_kind == FL_STUN_TAILSCALE_BINDING)
                g = STUN_BINDING;
            if (e->udp_kind == FL_TURN_CONTROL) g = TURN_CONTROL;
        }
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
    if (rc == FL_UNKNOWN && k->port == 80 && !strcmp(r->reason, "no_rule") &&
        wegame_installer(&s->rules, &s->samples[f->slot - 1].handshake.core, r)) return NULL;
    if (rc == FL_HIT && r->service_id == 3342 && !strcmp(r->host, "wegame.gtimg.com"))
        r->learnable = 0; /* Web assets and some promotional installers coexist. */
    if (rc == FL_HIT && r->service_id) return NULL;
    if (rc < 0) return "malformed";
    /* The TLS parser reserves no_evidence for a complete ClientHello
     * without SNI. Never override a name, ECH or parser failure by IP. */
    if (tls && rc == FL_UNKNOWN && !r->host[0] && !strcmp(r->reason, "no_evidence")) {
        if (fl_endpoint(&s->rules, k->family, k->remote, k->proto, k->port, r) == FL_HIT)
            return NULL;
        *gap = NO_HOST;
        return "no_evidence";
    }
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
            (!s->multiple || s->devices[i].ifindex == k->ifindex) &&
            !memcmp(s->devices[i].addr, k->client, 16)) return i + 1;
    if (s->ndev == MAX_DEVICES) return 0;
    struct device *d = &s->devices[s->ndev++];
    d->family = k->family;
    d->ifindex = k->ifindex;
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
#ifndef _WIN32
static void clear_trace(struct state *s);
static void trace_status(FILE *out, const struct state *s);
static void trace_http(struct state *s, const struct flow *f, const struct fl_result *result);
static void clear_http_diag(struct state *s);
static void http_diag_status(FILE *out, const struct state *s);
static void capture_http(struct state *s, const struct flow *f, const struct fl_result *r);
#endif

static void finalize(struct state *s, struct flow *f, const struct ev_event *e)
{
    struct fl_result result = {0};
    enum gap gap = GAP_COUNT;
    const char *reason = classify(s, f, e, &result, &gap);
    if (gap < GAP_COUNT) ++s->gaps[gap].flows;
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
            ++s->reasons[i].t.flows;
            f->reason_index = (unsigned char)(i + 1u);
        }
    }
#ifndef _WIN32
    if ((s->diag || s->trace) && f->key.port == 80 && f->slot && result.host[0] &&
        !strcmp(result.evidence, "http_host")) {
        if (s->diag) capture_http(s, f, &result);
        if (s->trace) trace_http(s, f, &result);
    }
#endif
    release_sample(s, f);
    f->gap_index = gap < GAP_COUNT ? (unsigned char)(gap + 1u) : 0;
    if (s->observe) {
        f->protocol_index = protocol_for(&f->key, e->udp_kind);
        if (f->protocol_index) ++s->protocols[f->protocol_index].flows;
    }
    f->device = device_index(s, &f->key);
    if (f->device) ++s->devices[f->device - 1].t.flows;
    ++s->total.flows;
    f->finalized = 1;
    learn(s, f, &result);
    if (remaining(s) && s->rows && f->generation == s->generation) {
        f->record = ++s->last_record;
        if (s->last_record > s->detail_capacity) s->overwritten = add(s->overwritten, 1);
        s->detail_dirty = 1;
        struct detail *d = &s->rows[row_slot(s, f->record)];
        d->key = f->key;
        d->gap = gap;
        d->protocol_index = f->protocol_index;
        d->cookie = f->cookie;
        d->born = f->born;
        d->result = result;
        d->last = s->now;
    }
}
static void increment(struct tally *t, u64 up, u64 down)
{ t->up = add(t->up, up); t->down = add(t->down, down); }

/* L2 keeps anonymous per-hour deltas. It never reads back L0 and therefore
 * still accounts a late meter for an evicted row of the same lease. A clock
 * correction cannot move future data into an earlier hour or extend a lease. */
static void advance_hour(struct state *s, u64 hour)
{
    if (hour == s->hour_last) return;
    if (hour < s->hour_last || hour - s->hour_last >= HOUR_BUCKETS)
        wipe(s->hours, sizeof(s->hours));
    else for (u64 i = s->hour_last + 1; i <= hour; ++i)
        memset(&s->hours[i % HOUR_BUCKETS], 0, sizeof(struct hour_bucket));
    s->hour_last = hour;
}

static void record_hour(struct state *s, u64 stamp, int known, int first, u64 up, u64 down)
{
    if (!stamp || (!first && !up && !down)) return;
    advance_hour(s, stamp / 3600u);
    struct hour_bucket *bucket = &s->hours[s->hour_last % HOUR_BUCKETS];
    bucket->hour = s->hour_last;
    struct tally *t = known ? &bucket->known : &bucket->unknown;
    if (first) t->flows = add(t->flows, 1);
    increment(t, up, down);
}

static void ingest(struct state *s, const char *buf, size_t len)
{
    struct ev_event e;
    if (!ev_parse_event(buf, len, &e)) { ++s->rejected; return; }
    if (e.kind == E_HEALTH) {
        if (!s->input) record_rates(s, e.value, now_ms());
        if (s->healthy && s->health[E_PID] != e.value[E_PID]) {
#ifndef _WIN32
            clear_http_diag(s);
            clear_trace(s);
#endif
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
    if (s->multiple && !e.key.ifindex) { ++s->rejected; return; }
    if (e.kind == E_FRAGMENT && (!s->observe || !s->rules.archive ||
        (e.key.port != 443 && e.key.port != 853 && (e.key.port != 80 || !s->http)))) return;
    struct flow *f = lookup(s, &e);
    if (!f) return;
    f->touched = s->now;
    if (e.kind == E_FRAGMENT) { fragment(s, f, &e); return; }
    int first = !f->finalized;
    if (first) {
        if (e.kind != E_FINAL) { ++s->orphaned; return; }
        finalize(s, f, &e);
    }
    if (e.value[E_UP] < f->up || e.value[E_DOWN] < f->down) { ++s->rejected; return; }
    u64 up = e.value[E_UP] - f->up, down = e.value[E_DOWN] - f->down;
    increment(&s->total, up, down);
    if (f->protocol_index) increment(&s->protocols[f->protocol_index], up, down);
    if (f->device) increment(&s->devices[f->device - 1].t, up, down);
    if (f->service) increment(&s->services[f->service - 1], up, down);
    else {
        s->unknown_up = add(s->unknown_up, up);
        s->unknown_down = add(s->unknown_down, down);
        if (f->reason_index) increment(&s->reasons[f->reason_index - 1u].t, up, down);
        if (f->gap_index) increment(&s->gaps[f->gap_index - 1u], up, down);
    }
    f->up = e.value[E_UP];
    f->down = e.value[E_DOWN];
    if (f->record && remaining(s) && s->rows && f->generation == s->generation) {
        time_t wall = time(NULL);
        u64 stamp = wall > 0 ? (u64)wall : 0;
        record_hour(s, stamp, f->service != 0, first, up, down);
        history_record(s->history, f, stamp, first, up, down);
        if (f->record > s->last_record || s->last_record - f->record >= s->detail_capacity) return;
        struct detail *d = &s->rows[row_slot(s, f->record)];
        if (d->cookie == f->cookie && d->born == f->born &&
            !memcmp(&d->key, &f->key, sizeof(f->key))) {
            d->up = f->up;
            d->down = f->down;
            d->last = stamp;
            struct history *h = s->history;
            if (h && stamp) {
                if (first) {
                    h->started[row_slot(s, f->record)] = stamp;
                    visit_record(h, f, d, stamp);
                }
                h->detail_end = stamp + 1u;
            }
            /* Only a fresh request checks this revision. Existing cursors
             * use the frozen view identified by its own serial. */
            ++s->detail_revision;
            if (s->last_record - f->record < LEGACY_ROWS) s->detail_dirty = 1;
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
static void write_detail(FILE *out, const struct detail *d, int multiple, u64 seq)
{
    const struct fl_key *k = &d->key;
    const struct fl_result *r = &d->result;
    char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN];
    fprintf(out, "{\"client\":\"%s\",\"dst\":\"%s\",\"sport\":%u,\"port\":%u,"
                 "\"proto\":\"%s\",\"host\":",
            address(k->family, k->client, client), address(k->family, k->remote, dst),
            k->sport, k->port, k->proto == 6 ? "tcp" : "udp");
    json(out, r->host);
    fprintf(out, ",\"id\":%u,\"name\":", r->service_id);
    json(out, r->service);
    fprintf(out, ",\"reason\":"); json(out, r->reason);
    fprintf(out, ",\"gap\":"); json(out, d->gap < GAP_COUNT ? gap_names[d->gap] : "");
    const struct protocol_info *p = &protocol_info[d->protocol_index];
    fprintf(out, ",\"protocol\":\"%s\",\"protocol_confidence\":\"%s\"", p->id, p->confidence);
    fprintf(out, ",\"evidence\":"); json(out, *r->evidence ? r->evidence : "none");
    if (seq) fprintf(out, ",\"seq\":\"%llu\"", seq);
    if (multiple) fprintf(out, ",\"ifindex\":%u", k->ifindex);
    fprintf(out, ",\"flows\":1,\"up_bytes\":\"%llu\",\"down_bytes\":\"%llu\","
                 "\"last\":%llu}", d->up, d->down, d->last);
}
static void records(FILE *out, const struct state *s)
{
    unsigned n = remaining(s) ? detail_count(s) : 0;
    unsigned count = n > LEGACY_ROWS ? LEGACY_ROWS : n;
    fprintf(out, "{\"rows\":[");
    for (unsigned i = 0; i < count; ++i) {
        if (i) fputc(',', out);
        write_detail(out, &s->rows[row_slot(s, s->last_record - i)], s->multiple, 0);
    }
    /* The compatibility window can hide rows still available via paging. */
    fprintf(out, "],\"evicted\":%llu}\n", add(s->overwritten, n - count));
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
                 "\"rules\":{\"version\":%u,\"count\":%u,\"generation\":%llu,\"reload_error\":\"%s\"},",
            s->profile->name, s->now - s->started, s->healthy ? s->now - s->heartbeat : 0,
            remaining(s), BOOL(s->learning && s->observe), BOOL(s->policy),
            s->rules.version, s->rules.rule_count, s->rules_generation, s->reload_error);
    rates(out, s);
    history_status(out, s);
#ifndef _WIN32
    http_diag_status(out, s);
    trace_status(out, s);
#endif
    fprintf(out, "\"detail_capacity\":%u,\"detail_count\":%u,\"detail_paging\":%s,"
                 "\"detail_epoch\":\"%s\",\"detail_error\":\"%s\",",
            s->detail_capacity, detail_count(s), BOOL(s->detail_paging),
            s->detail_epoch, s->detail_error);
    fprintf(out, "\"stats\":{\"up_bytes\":\"%llu\",\"down_bytes\":\"%llu\","
                 "\"accounted_up_bytes\":\"%llu\",\"accounted_down_bytes\":\"%llu\","
                 "\"unknown_up_bytes\":\"%llu\",\"unknown_down_bytes\":\"%llu\","
                 "\"packets\":\"%llu\",\"flows\":%llu,\"known\":%llu,\"unknown\":%llu,"
                 "\"dropped\":%llu,\"evicted\":%llu,\"rejected\":%llu,"
                 "\"orphaned\":%llu,\"sample_full\":%llu,\"fragments_absent\":%llu,"
                 "\"fragments_mismatched\":%llu,\"fragments_endpoint\":%llu},\"health\":{",
            s->healthy ? h[E_UP] : s->total.up, s->healthy ? h[E_DOWN] : s->total.down,
            s->total.up, s->total.down, s->unknown_up, s->unknown_down,
            h[E_PACKETS], s->total.flows, s->known, s->total.flows - s->known,
            add(h[E_DROPPED], s->rejected), s->evicted, s->rejected, s->orphaned, s->busy,
            s->fragments_absent, s->fragments_mismatched, s->fragments_endpoint);
    for (unsigned i = E_TABLE_FULL; i < E_DNS_WINDOW; ++i)
        fprintf(out, "%s\"%s\":%llu", i == E_TABLE_FULL ? "" : ",", ev_field_names[i], h[i]);
    int dns = s->observe && h[E_DNS_WINDOW] == FL_DNS_WINDOW_MS;
    fprintf(out, "},\"dns\":{\"enabled\":%s", BOOL(dns));
    for (unsigned i = E_DNS_WINDOW; i < E_FIELDS; ++i)
        fprintf(out, ",\"%s\":%llu", ev_field_names[i] + 4, dns ? h[i] : 0ull);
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
        if (s->multiple) fprintf(out, ",\"ifindex\":%u", s->devices[i].ifindex);
        tally(out, &s->devices[i].t);
    }
    fprintf(out, "],\"reasons\":[");
    for (unsigned i = 0; i < s->nreason; ++i) {
        fprintf(out, "%s{\"reason\":", i ? "," : "");
        json(out, s->reasons[i].text);
        tally(out, &s->reasons[i].t);
    }
    fprintf(out, "],\"gaps\":[");
    seen = 0;
    for (unsigned i = 0; i < GAP_COUNT; ++i) {
        if (!s->gaps[i].flows) continue;
        fprintf(out, "%s{\"reason\":\"%s\"", seen++ ? "," : "", gap_names[i]);
        tally(out, &s->gaps[i]);
    }
    fprintf(out, "],\"protocols\":[");
    seen = 0;
    for (unsigned i = 1; i < PROTOCOL_COUNT; ++i) {
        if (!s->protocols[i].flows) continue;
        const struct protocol_info *p = &protocol_info[i];
        fprintf(out, "%s{\"id\":\"%s\",\"label\":\"%s\",\"confidence\":\"%s\"",
                seen++ ? "," : "", p->id, p->label, p->confidence);
        tally(out, &s->protocols[i]);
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
static int snapshot(struct state *s)
{
    int ok = !s->detail_dirty || publish(s, s->output, records);
    if (ok) s->detail_dirty = 0;
    else remove(s->output);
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

/* All update profiles must accept the same image. A bare DIDX used for
 * development has no catalogue and is never an installable rule image. */
static int open_update(struct fl_rules *rules, const char *path)
{
    if (!fl_rules_open(rules, path, 1u << 20)) return 0;
    if (rules->count && rules->version <= INT32_MAX) return 1;
    fl_rules_close(rules);
    return 0;
}

static int compatible_catalog(const struct fl_rules *a, const struct fl_rules *b)
{
    if (!a->count || a->count != b->count) return 0;
    for (unsigned i = 0; i < a->count; ++i) {
        struct fl_service first, second;
        if (!fl_service_at(a, i, &first) || !fl_service_at(b, i, &second) ||
            first.service_id != second.service_id || first.learnable != second.learnable ||
            strcmp(first.service, second.service) || strcmp(first.category, second.category))
            return 0;
    }
    return 1;
}

static int check_rules(const char *path, const char *reference)
{
    struct fl_rules candidate = {0}, current = {0};
    int ok = open_update(&candidate, path);
    if (ok && reference)
        ok = open_update(&current, reference) && compatible_catalog(&current, &candidate);
    if (ok) {
        printf("{\"valid\":true,\"version\":%u,\"services\":%u,\"count\":%u,\"bytes\":%u}\n",
               candidate.version, candidate.count, candidate.rule_count, (unsigned)candidate.file.size);
    } else puts("{\"valid\":false}");
    fl_rules_close(&current);
    fl_rules_close(&candidate);
    return ok ? 0 : 1;
}

#ifndef _WIN32
/* The event loop is the only reader. Switch between messages, after fully
 * validating the new immutable inode. Existing service indices stay valid.
 * Handshakes retain &s->rules.file.view, never a pointer into the old map.
 * Finalized flows keep their attribution. Pending flows use the new index. */
static void reload_rules(struct state *s)
{
    struct fl_rules candidate = {0};
    if (!open_update(&candidate, s->rules_path)) {
        s->reload_error = "invalid_image";
        return;
    }
    if (!compatible_catalog(&s->rules, &candidate)) {
        fl_rules_close(&candidate);
        s->reload_error = "incompatible_catalog";
        return;
    }
    struct fl_rules previous = s->rules;
    s->rules = candidate;
    s->rules_generation = add(s->rules_generation, 1);
    s->reload_error = "";
    /* Never offer a learned policy hint from a withdrawn rule. */
    memset(s->leases, 0, sizeof(s->leases));
    fl_rules_close(&previous);
}

#include "http_diag.h"
#include "trace_diag.h"
#include "records_page.h"

static void clients(FILE *out, const struct state *s)
{
    fprintf(out, "run\t%s\t%s\n", s->device_epoch, s->iface);
    for (unsigned i = 0; i < s->ndev; ++i) {
        char ip[INET6_ADDRSTRLEN];
        const struct device *d = &s->devices[i];
        fprintf(out, "device-%03u\t%s", i + 1, address(d->family, d->addr, ip));
        if (s->multiple) fprintf(out, "\t%u", d->ifindex);
        fputc('\n', out);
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
    if (!seconds) clear_detail(s);
    else start_detail(s, seconds);
}
static int tick(struct state *s)
{
    if (reload_requested) {
        reload_requested = 0;
        reload_rules(s);
    }
    if (s->detail_end && !remaining(s)) clear_detail(s);
    request(s);
    if (s->diag && !online(s)) clear_http_diag(s);
    check_detail_memory(s);
    if (s->rows) {
        time_t wall = time(NULL);
        if (wall > 0) advance_hour(s, (u64)wall / 3600u);
        history_tick(s->history, wall > 0 ? (u64)wall : 0);
    }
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
static int bind_socket(const char *path, int type)
{
    struct sockaddr_un a = {0};
    a.sun_family = AF_UNIX;
    if (!*path || strlen(path) >= sizeof(a.sun_path)) { errno = ENAMETOOLONG; return -1; }
    memcpy(a.sun_path, path, strlen(path) + 1);
    int fd = socket(AF_UNIX, type | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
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
    if (chmod(path, 0600) || (type == SOCK_SEQPACKET && listen(fd, 4))) {
        close(fd); unlink(path); return -1;
    }
    return fd;
}
static int serve(struct state *s)
{
    int fd = bind_socket(s->sock, SOCK_DGRAM);
    if (fd < 0) { perror(s->sock); return 0; }
    int pages = bind_socket(s->path[8], SOCK_SEQPACKET);
    if (pages < 0) { perror(s->path[8]); close(fd); unlink(s->sock); return 0; }
    s->detail_paging = 1;
    restore_detail(s);
    unlink(s->path[3]);
    snprintf(s->device_epoch, sizeof(s->device_epoch), "%llu-%ld", monotonic_ns(), (long)getpid());
    publish_clients(s);
    int ok = publish(s, s->path[1], catalog) && snapshot(s);
    if (ok && s->restored_detail) { unlink(s->path[7]); s->restored_detail = 0; }
    if (ok) unlink(s->path[5]);
    /* A peer can connect before its datagram is readable. Never block the
     * event socket for a reader and never allocate per-connection pages. */
    enum { SLOTS = 6 };
    struct pollfd wait[SLOTS + FL_INTERFACES] = {{fd, POLLIN, 0}, {pages, POLLIN, 0}};
    u64 expires[SLOTS] = {0};
    for (unsigned i = 2; i < SLOTS; ++i) wait[i].fd = -1;
    char line[MAX_LINE + 1];
    while (ok && !stopping) {
        /* Wait on selected packet sockets only while below the UDP budget.
         * An exhausted queue cannot cause a busy loop. */
        unsigned udp = 0;
        if (s->trace && s->trace->udp.capacity &&
            udp_trace_polling(&s->trace->sampler, monotonic_ns())) {
            udp = s->trace->sampler.count;
            for (unsigned i = 0; i < udp; ++i)
                wait[SLOTS+i] = (struct pollfd){s->trace->sampler.lan[i].fd, POLLIN, 0};
        }
        int rc = poll(wait, SLOTS + udp, 200);
        if (rc < 0 && errno == EINTR) continue;
        if (rc < 0 || ((wait[0].revents | wait[1].revents) & (POLLERR | POLLNVAL | POLLHUP))) {
            ok = 0; break;
        }
        u64 ns = monotonic_ns(), now = ns / FL_SECOND_NS;
        if (s->diag && !http_diag_left(s->diag, ns)) clear_http_diag(s);
        if (s->now != now) {
            s->now = now;
            if (!tick(s)) { ok = 0; break; }
        }
        if (s->trace) trace_poll(s, ns, wait + SLOTS, udp);
        if (rc > 0 && (wait[0].revents & POLLIN)) {
            for (unsigned i = 0; i < 64; ++i) {
                ssize_t n = recv(fd, line, sizeof(line), 0);
                if (n < 0) {
                    if (errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR) ok = 0;
                    break;
                }
                ingest(s, line, (size_t)n);
            }
        }
        for (unsigned i = 2; i < SLOTS; ++i) {
            if (wait[i].fd < 0 || (!wait[i].revents && now < expires[i])) continue;
            if (wait[i].revents & POLLIN) page_serve(wait[i].fd, s);
            close(wait[i].fd);
            wait[i].fd = -1;
            if (wait[i].revents & POLLIN) break;
        }
        if (wait[1].revents & POLLIN) {
            int client = accept4(pages, NULL, NULL, SOCK_NONBLOCK | SOCK_CLOEXEC);
            if (client >= 0) {
                unsigned i = 2;
                while (i < SLOTS && wait[i].fd >= 0) ++i;
                if (i < SLOTS && page_peer(client)) {
                    wait[i] = (struct pollfd){client, POLLIN, 0};
                    expires[i] = now + 2;
                } else close(client);
            }
        }
    }
    stopping = 1;
    s->detail_paging = 0;
    clear_http_diag(s);
    clear_trace(s);
    for (unsigned i = 2; i < SLOTS; ++i) if (wait[i].fd >= 0) close(wait[i].fd);
    clear_detail(s);
    unlink(s->path[6]);
    s->device_epoch[0] = 0;
    if (!snapshot(s)) ok = 0;
    unlink(s->sock);
    unlink(s->path[8]);
    close(pages);
    close(fd);
    return ok;
}
#endif

static int configure(struct state *s, int argc, char **argv)
{
    s->profile = &profiles[1];
    s->detail_requested = LEGACY_ROWS;
    s->detail_dirty = 1;
    s->detail_error = "";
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
        else if (!strcmp(arg, "--interface") && !s->iface) {
            struct fl_interfaces list;
            if (!fl_interfaces_parse(&list, v)) return 0;
            s->multiple = list.count > 1;
            s->iface = v;
        } else if (!strcmp(arg, "--mode")) {
            s->observe = !strcmp(v, "observe");
            if (!s->observe && strcmp(v, "count")) return 0;
        } else if (!strcmp(arg, "--profile")) {
            unsigned j = 0;
            while (j < sizeof(profiles) / sizeof(profiles[0]) && strcmp(v, profiles[j].name)) ++j;
            if (j == sizeof(profiles) / sizeof(profiles[0])) return 0;
            s->profile = &profiles[j];
        } else if (!strcmp(arg, "--detail-rows")) {
            if (!parse_detail_rows(v, &s->detail_requested)) return 0;
        } else if (!strcmp(arg, "--detail-seconds")) {
            if (!duration(v, strlen(v), &seconds)) return 0;
        } else return 0;
    }
    if ((s->input && s->sock) || (!s->input && (seconds || s->output || s->status))) return 0;
    if (s->multiple && s->learning) return 0;
    if (!s->iface) s->iface = "br-lan";
    s->replay_seconds = seconds;
    s->detail_capacity = detail_plan(s, l0_memory());
    static const char *const names[] = {"records.json","catalog.json","learn.txt","detail.request","status.json",
                                        "detail.processing","clients.tsv","detail.restore","records.sock"};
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
    if (argc == 2 && !strcmp(argv[1], "--l0-info")) { print_l0_info(); return 0; }
    if (argc >= 2 && !strcmp(argv[1], "--check-rules")) {
        if (argc == 3 && argv[2][0]) return check_rules(argv[2], NULL);
        if (argc == 5 && argv[2][0] && !strcmp(argv[3], "--compatible-with") && argv[4][0])
            return check_rules(argv[2], argv[4]);
        return 2;
    }
#ifndef _WIN32
    if (argc == 4 && (!strcmp(argv[1], "--history") || !strcmp(argv[1], "--visits")) &&
        !strcmp(argv[2], "--state-dir") && argv[3][0]) return page_client(argv[3], argv[1], -1, NULL);
    if (argc == 4 && !strcmp(argv[1], "--records-page") &&
        !strcmp(argv[2], "--state-dir") && argv[3][0]) return page_client(argv[3], NULL, 0, NULL);
    if (argc == 5 && !strcmp(argv[1], "--http-diag") &&
        !strcmp(argv[3], "--state-dir") && argv[4][0]) return page_client(argv[4], argv[2], 0, NULL);
    if (argc >= 5 && !strcmp(argv[1], "--trace-diag") &&
        !strcmp(argv[argc-2], "--state-dir") && argv[argc-1][0])
        return page_client(argv[argc-1], argv[2], argc-5, argv+3);
#endif
    struct state *s = calloc(1, sizeof(*s));
    if (!s) return 1;
    s->started = s->now = now_sec();
    if (!configure(s, argc, argv)) {
        fprintf(stderr, "usage: %s [--rules FILE] [--state-dir DIR] [--socket FILE | --input FILE|-] "
                "[--interface NAME[,NAME...]] [--profile tiny|small|medium|large] [--mode observe|count] "
                "[--learning] [--policy] [--http] [--detail-rows auto|256|512|1024|2048|4096|8192|16384]\n"
                "read only: --l0-info | --records-page --state-dir DIR\n"
                "           --history --state-dir DIR | --visits --state-dir DIR\n"
                "           --check-rules FILE [--compatible-with FILE]\n"
                "Linux only: --http-diag start|stop|read --state-dir DIR\n"
                "            --trace-diag start [http|udp|both CLIENT_IP UDP_PORT] --state-dir DIR\n"
                "            --trace-diag read [EPOCH BEFORE] --state-dir DIR\n"
                "            --trace-diag stop --state-dir DIR\n"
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
#ifndef _WIN32
    if (!s->input && signal(SIGHUP, request_reload) == SIG_ERR) {
        perror("SIGHUP");
        free(s);
        return 1;
    }
#endif
    s->reload_error = "";
    if (!fl_rules_open(&s->rules, s->rules_path, (size_t)s->profile->archive_mib << 20)) {
        s->reload_error = "invalid_image";
        fprintf(stderr, "flowloomd: unavailable rules, identification disabled\n");
    } else s->rules_generation = 1;
    s->flows = calloc(s->profile->flows, sizeof(*s->flows));
    if (s->observe) s->samples = calloc(s->profile->samples, sizeof(*s->samples));
    s->services = calloc(s->rules.count + 1, sizeof(*s->services));
    int ok = s->flows && (!s->observe || s->samples) && s->services;
    if (ok && s->input) {
        if (s->replay_seconds) start_detail(s, s->replay_seconds);
        ok = publish(s, s->path[1], catalog) && replay(s);
    }
    else if (ok) {
#ifdef _WIN32
        fprintf(stderr, "flowloomd: use --input for Windows replay\n");
        ok = 0;
#else
        ok = serve(s);
#endif
    }
    clear_detail(s);
    free(s->flows);
    free(s->samples);
    free(s->services);
    fl_rules_close(&s->rules);
    free(s);
    return ok ? 0 : 1;
}
