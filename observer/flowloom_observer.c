// SPDX-License-Identifier: GPL-2.0-only
// Minimal Linux/libbpf loader for the FlowLoom TCX observer.
// It owns the BPF object's maps, forwards ring-buffer fragments over the
// flowloomd AF_UNIX datagram ABI, and periodically publishes health counters.
#define _GNU_SOURCE
#ifdef __linux__
#include <bpf/bpf.h>
#include <bpf/libbpf.h>
#include <errno.h>
#include <fcntl.h>
#include <net/if.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>
#endif
#include "abi.h"
#include "event_abi.h"
#ifdef __linux__

static volatile sig_atomic_t stop;
static void on_signal(int sig) { (void)sig; stop = 1; }

struct observer {
    int sock, ifindex;
    struct bpf_object *obj;
    struct ring_buffer *ring;
    struct bpf_link *ingress, *egress;
    struct bpf_map *settings, *health, *meters;
    unsigned dropped;
};

static int unix_connect(const char *path)
{
    struct sockaddr_un a = {0};
    if (strlen(path) >= sizeof(a.sun_path)) { errno = ENAMETOOLONG; return -1; }
    int fd = socket(AF_UNIX, SOCK_DGRAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return -1;
    a.sun_family = AF_UNIX;
    memcpy(a.sun_path, path, strlen(path) + 1);
    if (connect(fd, (struct sockaddr *)&a, sizeof(a))) { close(fd); return -1; }
    return fd;
}

static void ip_text(const struct fl_key *k, char *client, size_t cn,
                    char *dst, size_t dn)
{
    const void *a = k->client, *b = k->remote;
    if (!inet_ntop(k->family == 6 ? AF_INET6 : AF_INET, a, client, cn))
        snprintf(client, cn, "0.0.0.0");
    if (!inet_ntop(k->family == 6 ? AF_INET6 : AF_INET, b, dst, dn))
        snprintf(dst, dn, "0.0.0.0");
}

static int send_fragment(void *ctx, void *data, size_t size)
{
    struct observer *o = ctx;
    const struct fl_fragment *e = data;
    if (size < FL_HEADER || size != FL_HEADER + e->length ||
        e->abi != FL_OBS_ABI || !e->length || e->length > FL_PREFIX ||
        e->ordinal == 0 || e->ordinal > FL_FRAGMENTS) { ++o->dropped; return 0; }
    char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN];
    char hex[FL_PREFIX * 2 + 1];
    ip_text(&e->key, client, sizeof(client), dst, sizeof(dst));
    for (unsigned i = 0; i < e->length; ++i)
        snprintf(hex + i * 2, 3, "%02x", e->bytes[i]);
    int n = snprintf(NULL, 0,
        "{\"abi\":%u,\"event\":\"fragment\",\"client\":\"%s\","
        "\"dst\":\"%s\",\"proto\":\"%s\",\"sport\":%u,\"port\":%u,"
        "\"cookie\":%llu,\"born\":%llu,\"family\":%u,\"ifindex\":%u,"
        "\"vlan\":%u,\"offset\":%u,\"ordinal\":%u,\"fragment\":\"%s\"}",
        FLOWLOOM_EVENT_ABI, client, dst, e->key.proto == 17 ? "udp" : "tcp",
        e->key.sport, e->key.port, (unsigned long long)e->cookie,
        (unsigned long long)e->born, e->key.family, e->key.ifindex, e->key.vlan,
        e->offset, e->ordinal, hex);
    if (n <= 0 || (size_t)n >= FLOWLOOM_EVENT_MAX_LINE) { ++o->dropped; return 0; }
    char *line = malloc((size_t)n + 1);
    if (!line) { ++o->dropped; return 0; }
    snprintf(line, (size_t)n + 1,
        "{\"abi\":%u,\"event\":\"fragment\",\"client\":\"%s\","
        "\"dst\":\"%s\",\"proto\":\"%s\",\"sport\":%u,\"port\":%u,"
        "\"cookie\":%llu,\"born\":%llu,\"family\":%u,\"ifindex\":%u,"
        "\"vlan\":%u,\"offset\":%u,\"ordinal\":%u,\"fragment\":\"%s\"}",
        FLOWLOOM_EVENT_ABI, client, dst, e->key.proto == 17 ? "udp" : "tcp",
        e->key.sport, e->key.port, (unsigned long long)e->cookie,
        (unsigned long long)e->born, e->key.family, e->key.ifindex, e->key.vlan,
        e->offset, e->ordinal, hex);
    if (send(o->sock, line, (size_t)n, MSG_DONTWAIT) != n) ++o->dropped;
    free(line);
    return 0;
}

static int send_health(struct observer *o, unsigned pid)
{
    __u32 zero = 0;
    struct fl_health h = {0};
    if (bpf_map_lookup_elem(bpf_map__fd(o->health), &zero, &h)) return -1;
    char line[2048];
    unsigned long long dropped = h.lost + h.limited + h.table_full + o->dropped;
    int n = snprintf(line, sizeof(line),
        "{\"abi\":%u,\"event\":\"health\",\"dropped\":%llu,"
        "\"packets\":%llu,\"up_bytes\":%llu,\"down_bytes\":%llu,"
        "\"table_full\":%llu,\"limited\":%llu,\"unsupported\":%llu,"
        "\"truncated\":%llu,\"fragmented\":%llu,\"started\":%llu,"
        "\"observer_pid\":%u,\"replaced\":%llu}", FLOWLOOM_EVENT_ABI,
        dropped, h.packets, h.up_bytes, h.down_bytes, h.table_full, h.limited,
        h.unsupported, h.truncated, h.fragmented, h.started, pid, h.replaced);
    if (n < 0 || (size_t)n >= sizeof(line)) return -1;
    if (send(o->sock, line, (size_t)n, MSG_DONTWAIT) != n) return -1;
    return 0;
}

static int send_meter(struct observer *o, const struct fl_key *k,
                      const struct fl_meter *m, const char *event)
{
    char client[INET6_ADDRSTRLEN], dst[INET6_ADDRSTRLEN], line[2048];
    ip_text(k, client, sizeof(client), dst, sizeof(dst));
    int n = snprintf(line, sizeof(line),
        "{\"abi\":%u,\"event\":\"%s\",\"client\":\"%s\",\"dst\":\"%s\","
        "\"proto\":\"%s\",\"sport\":%u,\"port\":%u,\"cookie\":%llu,\"born\":%llu,"
        "\"family\":%u,\"ifindex\":%u,\"vlan\":%u,\"up_bytes\":%llu,\"down_bytes\":%llu,"
        "\"issued\":%u,\"flags\":%u}", FLOWLOOM_EVENT_ABI, event, client, dst,
        k->proto == 17 ? "udp" : "tcp", k->sport, k->port,
        (unsigned long long)m->cookie, (unsigned long long)m->born, k->family,
        k->ifindex, k->vlan, (unsigned long long)m->up_bytes,
        (unsigned long long)m->down_bytes, m->issued, m->flags);
    if (n < 0 || (size_t)n >= sizeof(line)) return -1;
    return send(o->sock, line, (size_t)n, MSG_DONTWAIT) == n ? 0 : -1;
}

static unsigned long long mono_ns(void)
{
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts)) return 0;
    return (unsigned long long)ts.tv_sec * 1000000000ull + (unsigned long long)ts.tv_nsec;
}

static void publish_meters(struct observer *o)
{
    struct fl_key key, next;
    struct fl_meter meter;
    int have = 0;
    while (bpf_map_get_next_key(bpf_map__fd(o->meters), have ? &key : NULL, &next) == 0) {
        if (!bpf_map_lookup_elem(bpf_map__fd(o->meters), &next, &meter) && meter.cookie) {
            unsigned long long age = mono_ns() > meter.born ? mono_ns() - meter.born : 0;
            int done = (meter.flags & (FL_CLOSED | FL_LOST | FL_LIMIT | FL_EXHAUSTED)) ||
                       age > 2000000000ull;
            const char *event = done ? "final" : "meter";
            (void)send_meter(o, &next, &meter, event);
            if (done)
                (void)bpf_map_delete_elem(bpf_map__fd(o->meters), &next);
        }
        key = next;
        have = 1;
    }
}

static int set_maps(struct observer *o, int observe, int http)
{
    __u32 zero = 0;
    struct fl_options options = {
        .observe = (fl_u32)observe, .http = (fl_u32)http,
        .starts_per_cpu = 32, .bytes_per_cpu = 32768,
    };
    return bpf_map_update_elem(bpf_map__fd(o->settings), &zero, &options, BPF_ANY);
}

static void usage(const char *name)
{
    fprintf(stderr, "usage: %s --object observe.bpf.o --interface br-lan "
                    "[--socket /var/run/flowloom/events.sock] [--http]\n", name);
}

int main(int argc, char **argv)
{
    const char *object = NULL, *iface = NULL;
    const char *socket_path = FLOWLOOM_EVENT_SOCKET;
    int http = 0;
    for (int i = 1; i < argc; ++i) {
        if ((!strcmp(argv[i], "--object") || !strcmp(argv[i], "--interface") ||
             !strcmp(argv[i], "--socket")) && i + 1 < argc) {
            if (!strcmp(argv[i], "--object")) object = argv[++i];
            else if (!strcmp(argv[i], "--interface")) iface = argv[++i];
            else socket_path = argv[++i];
        } else if (!strcmp(argv[i], "--http")) http = 1;
        else { usage(argv[0]); return 2; }
    }
    if (!object || !iface) { usage(argv[0]); return 2; }
    struct observer o = {.sock = -1};
    o.ifindex = if_nametoindex(iface);
    if (!o.ifindex) { perror("if_nametoindex"); return 1; }
    o.sock = unix_connect(socket_path);
    if (o.sock < 0) { perror(socket_path); return 1; }
    libbpf_set_strict_mode(LIBBPF_STRICT_ALL);
    o.obj = bpf_object__open_file(object, NULL);
    if (!o.obj) { fprintf(stderr, "observer: open BPF object failed\n"); return 1; }
    o.settings = bpf_object__find_map_by_name(o.obj, "settings");
    o.health = bpf_object__find_map_by_name(o.obj, "health");
    o.meters = bpf_object__find_map_by_name(o.obj, "meters");
    struct bpf_map *events = bpf_object__find_map_by_name(o.obj, "events");
    struct bpf_program *in = bpf_object__find_program_by_name(o.obj, "lan_in");
    struct bpf_program *out = bpf_object__find_program_by_name(o.obj, "lan_out");
    if (!o.settings || !o.health || !o.meters || !events || !in || !out || bpf_object__load(o.obj)) {
        fprintf(stderr, "observer: BPF object load or map lookup failed\n");
        bpf_object__close(o.obj); close(o.sock); return 1;
    }
    if (set_maps(&o, 1, http)) { perror("settings map"); goto fail; }
    struct bpf_tcx_opts opts = {.sz = sizeof(opts)};
    o.ingress = bpf_program__attach_tcx(in, o.ifindex, &opts);
    o.egress = bpf_program__attach_tcx(out, o.ifindex, &opts);
    if (!o.ingress || !o.egress) { fprintf(stderr, "observer: TCX attach failed\n"); goto fail; }
    struct ring_buffer *ring = ring_buffer__new(bpf_map__fd(events), send_fragment, &o, NULL);
    if (!ring) { fprintf(stderr, "observer: ring buffer setup failed\n"); goto fail; }
    o.ring = ring;
    signal(SIGINT, on_signal); signal(SIGTERM, on_signal);
    unsigned pid = (unsigned)getpid();
    while (!stop) {
        int rc = ring_buffer__poll(ring, 1000);
        if (rc < 0 && rc != -EINTR) { fprintf(stderr, "observer: ring poll %d\n", rc); break; }
        publish_meters(&o);
        (void)send_health(&o, pid);
    }
    ring_buffer__free(ring);
    bpf_link__destroy(o.egress); bpf_link__destroy(o.ingress);
    bpf_object__close(o.obj); close(o.sock); return 0;
fail:
    if (o.egress) bpf_link__destroy(o.egress);
    if (o.ingress) bpf_link__destroy(o.ingress);
    bpf_object__close(o.obj); close(o.sock); return 1;
}
#else
int main(void) { return 1; }
#endif
