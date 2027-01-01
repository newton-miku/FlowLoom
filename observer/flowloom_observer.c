// SPDX-License-Identifier: GPL-2.0-only
// Linux TCX owner. The packet path never waits on this process or flowloomd.
#define _GNU_SOURCE
#ifdef __linux__
#include <bpf/bpf.h>
#include <bpf/libbpf.h>
#include <errno.h>
#include <net/if.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>
#include "event_abi.h"
#include "delivery.h"
#include "interfaces.h"

#define BATCH 64u
#define TICK_NS FL_SECOND_NS
#define DRAIN_NS (TICK_NS / 40)
#define SOCKET_WAIT_NS (10 * TICK_NS)
#define SOCKET_RETRY_NS (50 * 1000000ull)
#define ARRAY_SIZE(a) (sizeof(a) / sizeof((a)[0]))

static volatile sig_atomic_t stop;
static void on_signal(int sig) { (void)sig; stop = 1; }

struct profile { const char *name; unsigned slots, starts, bytes; };
static const struct profile profiles[] = {
    {"tiny", 1024, 8, 8192}, {"small", 4096, 32, 32768},
    {"medium", 8192, 64, 65536}, {"large", 65536, 256, 262144},
};

struct observer {
    const struct profile *profile;
    const char *socket_path;
    struct bpf_object *obj;
    struct ring_buffer *ring;
    struct bpf_link *links[2 * FL_INTERFACES];
    unsigned nlinks;
    struct fl_interfaces interfaces;
    fl_u32 indices[FL_INTERFACES];
    int sock, cpus, meters, health, observe, batch, congested;
    struct fl_health *per_cpu;
    struct delivery *sent;
    fl_u64 dropped, last_full, pressure_until, retry_until;
    fl_u64 dns_expired, dns_retired, dns_floor;
};

static fl_u64 mono_ns(void)
{
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts)) { perror("clock_gettime"); exit(1); }
    return (fl_u64)ts.tv_sec * FL_SECOND_NS + (fl_u64)ts.tv_nsec;
}

static int reconnect(struct observer *o)
{
    struct sockaddr_un a = {0};
    size_t n = strlen(o->socket_path);
    if (!n || n >= sizeof(a.sun_path)) { errno = ENAMETOOLONG; return -1; }
    int fd = socket(AF_UNIX, SOCK_DGRAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
    if (fd < 0) return -1;
    a.sun_family = AF_UNIX;
    memcpy(a.sun_path, o->socket_path, n + 1);
    if (connect(fd, (struct sockaddr *)&a, sizeof(a))) {
        int error = errno;
        close(fd);
        errno = error;
        return -1;
    }
    o->sock = fd;
    // A new consumer cannot accept meter updates before its first final.
    memset(o->sent, 0, sizeof(*o->sent) * o->profile->slots * 2u);
    return 0;
}

static int transient_socket_error(int error)
{
    return error == ENOENT || error == ECONNREFUSED || error == ECONNRESET ||
           error == ENOTCONN;
}

static int reconnect_wait(struct observer *o, fl_u64 timeout)
{
    fl_u64 deadline = mono_ns() + timeout;
    int error = ENOENT;
    for (;;) {
        if (!reconnect(o)) return 0;
        error = errno;
        if (stop || !transient_socket_error(error)) break;
        fl_u64 now = mono_ns();
        if (now >= deadline) break;
        fl_u64 remain = deadline - now;
        int wait_ms = (int)((remain + 999999ull) / 1000000ull);
        int retry_ms = (int)(SOCKET_RETRY_NS / 1000000ull);
        if (wait_ms > retry_ms) wait_ms = retry_ms;
        while (poll(NULL, 0, wait_ms) < 0 && errno == EINTR && !stop) {}
    }
    errno = error;
    return -1;
}

static int deliver(struct observer *o, const char *line, size_t n, int cumulative)
{
    while (o->sock >= 0 && !stop) {
        ssize_t rc = send(o->sock, line, n, MSG_DONTWAIT | MSG_NOSIGNAL);
        if (rc == (ssize_t)n) return 1;
        if (rc < 0 && errno == EINTR) continue;
        if (rc < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == ENOBUFS)) {
            // An unconnected AF_UNIX receiver often has only ten queue slots.
            // Share one bounded wait budget across the entire meter scan.
            // Never stall fragment delivery or the kernel's forwarding path.
            if (!cumulative || mono_ns() >= o->retry_until) break;
            struct pollfd wait = {.fd = o->sock, .events = POLLOUT};
            int ready = poll(&wait, 1, 1);
            if (ready < 0 && errno != EINTR) break;
            continue;
        }
        if (rc < 0) {
            close(o->sock);
            o->sock = -1;  // The consumer may have restarted. Retry on the next tick.
        }
        break;
    }
    // An unsent cumulative update remains pending in the flow map. Charge
    // it as lost only if the flow expires before a later retry succeeds.
    if (cumulative) o->congested = 1;
    else ++o->dropped;
    return 0;
}

static int identity(char *buf, size_t cap, const char *kind, const struct fl_key *k,
                    fl_u64 cookie, fl_u64 born)
{
    char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN];
    int af = k->family == 4 ? AF_INET : k->family == 6 ? AF_INET6 : 0;
    if (!af || (k->proto != 6 && k->proto != 17) || !cookie || !born ||
        !inet_ntop(af, k->client, client, sizeof(client)) ||
        !inet_ntop(af, k->remote, dst, sizeof(dst))) return -1;
    return snprintf(buf, cap,
        "{\"abi\":%u,\"event\":\"%s\",\"client\":\"%s\",\"dst\":\"%s\","
        "\"proto\":\"%s\",\"sport\":%u,\"port\":%u,\"cookie\":%llu,\"born\":%llu,"
        "\"family\":%u,\"ifindex\":%u,\"vlan\":%u,",
        FLOWLOOM_EVENT_ABI, kind, client, dst, k->proto == 17 ? "udp" : "tcp",
        k->sport, k->port, cookie, born, k->family, k->ifindex, k->vlan);
}

static int send_fragment(void *ctx, void *data, size_t size)
{
    struct observer *o = ctx;
    const struct fl_fragment *e = data;
    static const char hex[] = "0123456789abcdef";
    char line[FL_PREFIX * 2 + 512];
    _Static_assert(sizeof(line) <= FLOWLOOM_EVENT_MAX_LINE, "wire size");
    if (!o->observe || size < FL_HEADER || e->abi != FL_OBS_ABI || e->key.proto != 6 ||
        !e->length || e->length > FL_PREFIX || size != FL_HEADER + e->length ||
        e->offset > FL_PREFIX - e->length || !e->ordinal || e->ordinal > FL_FRAGMENTS)
        goto invalid;
    int n = identity(line, sizeof(line), "fragment", &e->key, e->cookie, e->born);
    if (n < 0 || (size_t)n >= sizeof(line)) goto invalid;
    int m = snprintf(line + n, sizeof(line) - n,
        "\"offset\":%u,\"ordinal\":%u,\"fragment\":\"", e->offset, e->ordinal);
    if (m < 0 || (size_t)n + m + e->length * 2u + 2u > sizeof(line)) goto invalid;
    n += m;
    for (unsigned i = 0; i < e->length; ++i) {
        line[n++] = hex[e->bytes[i] >> 4];
        line[n++] = hex[e->bytes[i] & 15];
    }
    line[n++] = '"';
    line[n++] = '}';
    deliver(o, line, (size_t)n, 0);
    return 0;
invalid:
    ++o->dropped;
    return 0;
}

static int publish_meters(struct observer *o, fl_u64 now);

static int publish_tick(struct observer *o, fl_u64 now)
{
    __u32 zero = 0;
    struct fl_health h = {0};
    // A per-CPU map lookup writes one 8-byte-aligned value for EVERY possible CPU.
    _Static_assert(sizeof(struct fl_health) % 8 == 0, "per-CPU value stride");
    if (bpf_map_lookup_elem(o->health, &zero, o->per_cpu)) return -1;
    for (int i = 0; i < o->cpus; ++i) {
        const struct fl_health *p = &o->per_cpu[i];
        h.packets += p->packets; h.up_bytes += p->up_bytes;
        h.down_bytes += p->down_bytes; h.table_full += p->table_full;
        h.limited += p->limited; h.unsupported += p->unsupported;
        h.truncated += p->truncated; h.fragmented += p->fragmented;
        h.started += p->started; h.replaced += p->replaced;
        h.lost += p->lost;
        h.dns.requests += p->dns.requests;
        h.dns.responses += p->dns.responses;
        h.dns.matched += p->dns.matched;
        h.dns.timeout += p->dns.timeout;
        h.dns.ambiguous += p->dns.ambiguous;
        h.dns.filtered += p->dns.filtered;
        h.dns.malformed += p->dns.malformed;
        h.dns.unmatched += p->dns.unmatched;
    }
    if (h.table_full != o->last_full) o->pressure_until = now + 6 * TICK_NS;
    o->last_full = h.table_full;
    if (o->sock < 0) (void)reconnect(o);
    /* Publish health first. A full meter batch can fill the Unix socket.
     * Timeout snapshots incorporate the last completed meter scan. */
    char line[1024];
    int n = snprintf(line, sizeof(line),
        "{\"abi\":%u,\"event\":\"health\",\"dropped\":%llu,"
        "\"packets\":%llu,\"up_bytes\":%llu,\"down_bytes\":%llu,"
        "\"table_full\":%llu,\"limited\":%llu,\"unsupported\":%llu,"
        "\"truncated\":%llu,\"fragmented\":%llu,\"started\":%llu,"
        "\"observer_pid\":%u,\"replaced\":%llu}", FLOWLOOM_EVENT_ABI,
        h.lost + h.limited + h.table_full + o->dropped, h.packets, h.up_bytes,
        h.down_bytes, h.table_full, h.limited, h.unsupported, h.truncated,
        h.fragmented, h.started, (unsigned)getpid(), h.replaced);
    if (n < 0 || (size_t)n >= sizeof(line)) return -1;
    if (o->observe) {
        int m = snprintf(line + n - 1, sizeof(line) - (size_t)n + 1,
            ",\"dns_window_ms\":%u,\"dns_requests\":%llu,\"dns_responses\":%llu,"
            "\"dns_matched\":%llu,\"dns_timeout\":%llu,\"dns_ambiguous\":%llu,"
            "\"dns_filtered\":%llu,\"dns_malformed\":%llu,\"dns_unmatched\":%llu}",
            FL_DNS_WINDOW_MS, h.dns.requests, h.dns.responses, h.dns.matched,
            o->dns_floor, h.dns.ambiguous, h.dns.filtered, h.dns.malformed,
            h.dns.unmatched);
        if (m < 0 || (size_t)n - 1 + m >= sizeof(line)) return -1;
        n += m - 1;
    }
    deliver(o, line, (size_t)n, 0);
    /* Count silent expiries during the existing locked scan. Outstanding
     * entries, retired entries and TCX-expired entries are disjoint. Read
     * TCX totals first so a concurrent transition can only lag one tick. */
    o->dns_expired = o->dns_retired;
    if (publish_meters(o, now)) return -1;
    h.dns.timeout += o->dns_expired;
    if (h.dns.timeout > o->dns_floor) o->dns_floor = h.dns.timeout;
    return 0;
}

static int send_meter(struct observer *o, const struct fl_key *k,
                      const struct fl_meter *m, const char *kind)
{
    char line[512];
    int n = identity(line, sizeof(line), kind, k, m->cookie, m->born);
    if (n < 0 || (size_t)n >= sizeof(line)) return 0;
    unsigned flags = m->flags;
    if (!flags && o->observe && k->proto == 17 && k->port != 53)
        flags = fl_udp_evidence(k, fl_issued(m), m->udp_kind);
    int more = snprintf(line + n, sizeof(line) - n,
        "\"up_bytes\":%llu,\"down_bytes\":%llu,\"issued\":%u,\"flags\":%u}",
        m->up_bytes, m->down_bytes, fl_issued(m), flags);
    if (more < 0 || (size_t)n + more >= sizeof(line)) return 0;
    return deliver(o, line, (size_t)n + more, 1);
}

static void publish_one(struct observer *o, const struct fl_key *k,
                        const struct fl_meter *m, fl_u64 now)
{
    if (!fl_final_due(m, now)) return;
    int expired = o->observe && k->proto == 17 && k->port == 53 &&
                  fl_dns_expired(&m->dns, now);
    if (expired) o->dns_expired++;
    struct delivery *d = delivery_slot(o->sent, o->profile->slots, m);
    int known = d->cookie == m->cookie && d->born == m->born;
    if (known) d->seen = now;
    if (!o->congested && (!known || d->up != m->up_bytes || d->down != m->down_bytes) &&
        send_meter(o, k, m, known ? "meter" : "final")) {
        *d = (struct delivery){m->cookie, m->born, m->up_bytes, m->down_bytes, now};
        known = 1;
    }
    // Final terminates classification, not accounting. Only idle entries expire.
    int pressure = now < o->pressure_until;
    unsigned seconds = (m->flags & FL_CLOSED) ? 2u :
                       k->proto == 17 ? (pressure ? 3u : 30u) : (pressure ? 30u : 120u);
    int pending = !known || d->up != m->up_bytes || d->down != m->down_bytes;
    if (pending) seconds += 3;
    if (now < m->last || now - m->last < seconds * TICK_NS) return;
    // A new SYN or a late return packet may have arrived during the batch.
    struct fl_meter current;
    if (!bpf_map_lookup_elem_flags(o->meters, k, &current, BPF_F_LOCK) &&
        current.cookie == m->cookie && current.born == m->born && current.last == m->last &&
        !bpf_map_delete_elem(o->meters, k)) {
        if (expired) o->dns_retired++;
        if (known) d->seen = 0;
        if (pending) ++o->dropped;
    }
}

static int publish_meters(struct observer *o, fl_u64 now)
{
    o->congested = o->sock < 0;
    o->retry_until = mono_ns() + DRAIN_NS;
    // Bucket cursors remain valid when an expired entry is removed.
    if (o->batch) {
        struct bpf_map_batch_opts opts = {.sz = sizeof(opts), .elem_flags = BPF_F_LOCK};
        struct fl_key keys[BATCH];
        struct fl_meter meters[BATCH];
        __u32 cursor = 0, next = 0;
        for (unsigned done = 0; done < o->profile->slots && !stop; ) {
            __u32 count = BATCH;
            int rc = bpf_map_lookup_batch(o->meters, done ? &cursor : NULL, &next,
                                          keys, meters, &count, &opts);
            int error = errno;
            if (rc && error != ENOENT) {
                if (error != EINVAL && error != EOPNOTSUPP && error != ENOSPC) return -1;
                o->batch = 0;
                o->dns_expired = o->dns_retired;
                break;
            }
            for (__u32 i = 0; i < count; ++i) publish_one(o, &keys[i], &meters[i], now);
            if (rc || !count) return 0;
            cursor = next;
            done += count;
        }
        if (o->batch) return 0;
    }
    // Some kernels lack locked batch reads. Resolve the successor BEFORE
    // deleting the current key, otherwise get_next_key restarts at the head.
    struct fl_key key, next;
    if (bpf_map_get_next_key(o->meters, NULL, &key)) return errno == ENOENT ? 0 : -1;
    for (unsigned n = 0; n < o->profile->slots && !stop; ++n) {
        int end = bpf_map_get_next_key(o->meters, &key, &next);
        if (end && errno != ENOENT) return -1;
        struct fl_meter meter;
        if (!bpf_map_lookup_elem_flags(o->meters, &key, &meter, BPF_F_LOCK))
            publish_one(o, &key, &meter, now);
        else if (errno != ENOENT) return -1;
        if (end) break;
        key = next;
    }
    return 0;
}

static struct bpf_map *checked_map(struct bpf_object *obj, const char *name,
                                   enum bpf_map_type type, size_t key, size_t value)
{
    struct bpf_map *map = bpf_object__find_map_by_name(obj, name);
    if (!map || bpf_map__type(map) != type || bpf_map__key_size(map) != key ||
        bpf_map__value_size(map) != value) {
        fprintf(stderr, "observer: invalid map ABI for %s\n", name);
        return NULL;
    }
    return map;
}

static int attach(struct observer *o, const char *object, int http)
{
    o->obj = bpf_object__open_file(object, NULL);
    if (!o->obj) { fprintf(stderr, "observer: BPF open failed\n"); return -1; }
    struct bpf_map *settings = checked_map(o->obj, "settings", BPF_MAP_TYPE_ARRAY,
                                           sizeof(fl_u32), sizeof(struct fl_options));
    struct bpf_map *health = checked_map(o->obj, "health", BPF_MAP_TYPE_PERCPU_ARRAY,
                                         sizeof(fl_u32), sizeof(struct fl_health));
    struct bpf_map *meters = checked_map(o->obj, "meters_v2", BPF_MAP_TYPE_HASH,
                                         sizeof(struct fl_key), sizeof(struct fl_meter));
    struct bpf_map *events = checked_map(o->obj, "events", BPF_MAP_TYPE_RINGBUF, 0, 0);
    struct bpf_program *in = bpf_object__find_program_by_name(o->obj, "lan_in");
    struct bpf_program *out = bpf_object__find_program_by_name(o->obj, "lan_out");
    if (!settings || !health || !meters || !events || !in || !out ||
        bpf_map__set_max_entries(meters, o->profile->slots) || bpf_object__load(o->obj))
        return -1;
    o->health = bpf_map__fd(health);
    o->meters = bpf_map__fd(meters);
    __u32 zero = 0;
    struct fl_options options = {
        .observe = o->observe, .http = o->observe && http,
        .starts_per_cpu = o->observe ? o->profile->starts : 0,
        .bytes_per_cpu = o->observe ? o->profile->bytes : 0,
    };
    memcpy(options.interfaces, o->indices, sizeof(options.interfaces));
    if (bpf_map_update_elem(bpf_map__fd(settings), &zero, &options, BPF_ANY)) return -1;
    o->ring = ring_buffer__new(bpf_map__fd(events), send_fragment, o, NULL);
    if (!o->ring) return -1;
    struct bpf_tcx_opts opts = {.sz = sizeof(opts)};
    for (unsigned i = 0; i < o->interfaces.count; ++i) {
        for (unsigned d = 0; d < 2; ++d) {
            struct bpf_link *link = bpf_program__attach_tcx(d ? out : in, (int)o->indices[i], &opts);
            if (!link) return -1;
            o->links[o->nlinks++] = link;
        }
    }
    return 0;
}

static int run(struct observer *o)
{
    fl_u64 next = 0;
    while (!stop) {
        fl_u64 now = mono_ns();
        if (now >= next) {
            for (unsigned i = 0; i < o->interfaces.count; ++i)
                if (if_nametoindex(o->interfaces.names[i]) != o->indices[i]) {
                    fprintf(stderr, "observer: LAN interface changed, closing all links\n");
                    return 1;
                }
            // Drain ready fragments before finalizing any generation.
            if (ring_buffer__consume(o->ring) < 0 || publish_tick(o, now)) {
                perror("observer: tick"); return 1;
            }
            next = now + TICK_NS;
        }
        now = mono_ns();
        int timeout = next > now ? (int)((next - now + 999999) / 1000000) : 0;
        int rc = ring_buffer__poll(o->ring, timeout);
        if (rc < 0 && rc != -EINTR) {
            fprintf(stderr, "observer: ring poll %d\n", rc);
            return 1;
        }
    }
    return 0;
}

static void usage(const char *name)
{
    fprintf(stderr, "usage: %s --object observe.bpf.o --interface br-lan[,br-iot,...] "
                    "[--socket PATH] [--mode observe|count] [--http] "
                    "[--profile tiny|small|medium|large]\n", name);
}

int main(int argc, char **argv)
{
    const char *object = NULL, *iface = NULL;
    struct observer o = {.sock = -1, .socket_path = FLOWLOOM_EVENT_SOCKET,
                         .profile = &profiles[1], .observe = 1, .batch = 1};
    int http = 0, result = 1;
    for (int i = 1; i < argc; ++i) {
        const char *arg = argv[i];
        if (!strcmp(arg, "--http")) { http = 1; continue; }
        if (!strcmp(arg, "--help")) { usage(argv[0]); return 0; }
        if (++i == argc || !argv[i][0]) goto invalid;
        const char *v = argv[i];
        if (!strcmp(arg, "--object")) object = v;
        else if (!strcmp(arg, "--interface") && !iface) iface = v;
        else if (!strcmp(arg, "--socket")) o.socket_path = v;
        else if (!strcmp(arg, "--mode")) {
            if (!strcmp(v, "observe")) o.observe = 1;
            else if (!strcmp(v, "count")) o.observe = 0;
            else goto invalid;
        } else if (!strcmp(arg, "--profile")) {
            unsigned j = 0;
            while (j < ARRAY_SIZE(profiles) && strcmp(profiles[j].name, v)) ++j;
            if (j == ARRAY_SIZE(profiles)) goto invalid;
            o.profile = &profiles[j];
        } else goto invalid;
    }
    if (!object || !iface || !fl_interfaces_parse(&o.interfaces, iface)) goto invalid;
    for (unsigned i = 0; i < o.interfaces.count; ++i) {
        o.indices[i] = if_nametoindex(o.interfaces.names[i]);
        if (!o.indices[i]) { perror("if_nametoindex"); return 1; }
        for (unsigned j = 0; j < i; ++j)
            if (o.indices[i] == o.indices[j]) goto invalid;
    }
    o.cpus = libbpf_num_possible_cpus();
    if (o.cpus <= 0 || !(o.per_cpu = calloc((size_t)o.cpus, sizeof(*o.per_cpu))) ||
        !(o.sent = calloc(o.profile->slots * 2u, sizeof(*o.sent)))) {
        fprintf(stderr, "observer: cannot allocate profile state\n"); goto cleanup;
    }
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);
    if (reconnect_wait(&o, SOCKET_WAIT_NS) || stop) {
        if (stop) result = 0;
        else perror(o.socket_path);
        goto cleanup;
    }
    if (attach(&o, object, http)) {
        fprintf(stderr, "observer: TCX initialization failed\n"); goto cleanup;
    }
    result = run(&o);
cleanup:
    while (o.nlinks) bpf_link__destroy(o.links[--o.nlinks]);
    if (o.ring) ring_buffer__free(o.ring);
    if (o.obj) bpf_object__close(o.obj);
    if (o.sock >= 0) close(o.sock);
    free(o.per_cpu);
    free(o.sent);
    return result;
invalid:
    usage(argv[0]);
    return 2;
}
#else
int main(void) { return 1; }
#endif
