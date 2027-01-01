// SPDX-License-Identifier: GPL-2.0-only
// Independent, read-only physical WAN meter. No packet path, learning or policy.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <limits.h>
#include <linux/ethtool.h>
#include <linux/sockios.h>
#include <net/if.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#define PORTS 16
#define MAX_STATS 512
#define INTERVAL 30
#define REFRESH 300
#define HELPER "/usr/libexec/flowloom/interfaces wan"
#define LOCK "wan.lock"
#define SNAP "wan.json"

enum source { NONE, SWITCH, NETDEV };
struct bytes { uint64_t up, down; };
struct reading {
    char name[IFNAMSIZ];
    unsigned index;
    enum source source;
    struct bytes raw;
};
struct sample {
    struct reading ports[PORTS];
    unsigned n;
    bool missing;
};
struct total {
    struct reading prev;
    struct bytes day;
    enum source source;
};
struct meter {
    struct total ports[PORTS];
    unsigned n, gaps;
    struct bytes day, lifetime;
    time_t since, day_since, last, tick;
    int64_t monotonic;
    char date[16];
    bool partial, degraded, gap, valid, overflow;
};

static const char *boolean(bool b) { return b ? "true" : "false"; }

static bool valid_name(const char *name)
{
    return name[0] && name[0] != '-' && strcmp(name, ".") && strcmp(name, "..") &&
        strspn(name, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-") == strlen(name);
}

// Reuse the OpenWrt topology and role checks only on discovery. Require the
// terminator and a successful exit before accepting even a single port.
static bool parse_ports(FILE *f, struct sample *s)
{
    struct sample candidate = {0};
    char line[128], name[IFNAMSIZ], extra;
    unsigned index;
    while (fgets(line, sizeof(line), f)) {
        if (!strcmp(line, "end 0\n") || !strcmp(line, "end 1\n")) {
            if (fgetc(f) != EOF || ferror(f)) return false;
            candidate.missing = line[4] == '1';
            *s = candidate;
            return true;
        }
        if (candidate.n == PORTS ||
            sscanf(line, "port %15s %u %c", name, &index, &extra) != 2 ||
            !index || !valid_name(name)) return false;
        for (unsigned i = 0; i < candidate.n; ++i)
            if (!strcmp(candidate.ports[i].name, name) || candidate.ports[i].index == index)
                return false;
        struct reading *p = &candidate.ports[candidate.n++];
        strcpy(p->name, name);
        p->index = index;
    }
    return false;
}

static bool discover(struct sample *s)
{
    FILE *f = popen(HELPER, "r");
    if (!f) return false;
    bool ok = parse_ports(f, s);
    return pclose(f) == 0 && ok;
}

static bool ethtool(int fd, const char *name, void *data)
{
    struct ifreq req = {0};
    strcpy(req.ifr_name, name);
    req.ifr_data = data;
    return ioctl(fd, SIOCETHTOOL, &req) == 0;
}

// MediaTek DSA can expose both the Linux tx_bytes/rx_bytes and the actual
// switch TxBytes/RxBytes. Only the second pair qualifies for this source.
static int counter(const unsigned char *names, unsigned n, const char *key)
{
    int index = -1;
    for (unsigned i = 0; i < n; ++i) {
        if (!strncmp((const char *)names + i * ETH_GSTRING_LEN, key, ETH_GSTRING_LEN)) {
            if (index >= 0) return -1;
            index = (int)i;
        }
    }
    return index;
}

static bool switch_stats(int fd, struct reading *p)
{
    struct ethtool_drvinfo driver = { .cmd = ETHTOOL_GDRVINFO };
    if (!ethtool(fd, p->name, &driver) || !driver.n_stats || driver.n_stats > MAX_STATS) return false;
    unsigned n = driver.n_stats;
    struct ethtool_gstrings *names = calloc(1, sizeof(*names) + n * ETH_GSTRING_LEN);
    if (!names) return false;
    names->cmd = ETHTOOL_GSTRINGS;
    names->string_set = ETH_SS_STATS;
    names->len = n;
    bool ok = ethtool(fd, p->name, names) && names->len == n;
    int tx = ok ? counter(names->data, n, "TxBytes") : -1;
    int rx = ok ? counter(names->data, n, "RxBytes") : -1;
    free(names);
    if (tx < 0 || rx < 0) return false;
    struct ethtool_stats *stats = calloc(1, sizeof(*stats) + n * sizeof(stats->data[0]));
    if (!stats) return false;
    stats->cmd = ETHTOOL_GSTATS;
    stats->n_stats = n;
    ok = ethtool(fd, p->name, stats) && stats->n_stats == n;
    if (ok) p->raw = (struct bytes){stats->data[tx], stats->data[rx]};
    free(stats);
    return ok;
}

static bool read_uint(const char *name, const char *key, uint64_t *out)
{
    char path[128], text[32], *end;
    snprintf(path, sizeof(path), "/sys/class/net/%s/%s", name, key);
    FILE *f = fopen(path, "r");
    if (!f) return false;
    bool ok = fgets(text, sizeof(text), f) != NULL;
    fclose(f);
    if (!ok || text[0] < '0' || text[0] > '9') return false;
    errno = 0;
    uint64_t n = strtoull(text, &end, 10);
    if (errno || strcmp(end, "\n")) return false;
    *out = n;
    return true;
}

static bool sample_port(int fd, struct reading *p)
{
    uint64_t index;
    p->source = NONE;
    if (!read_uint(p->name, "ifindex", &index) || index != p->index) return false;
    if (fd >= 0 && switch_stats(fd, p)) p->source = SWITCH;
    else if (read_uint(p->name, "statistics/tx_bytes", &p->raw.up) &&
             read_uint(p->name, "statistics/rx_bytes", &p->raw.down)) p->source = NETDEV;
    if (!read_uint(p->name, "ifindex", &index) || index != p->index) p->source = NONE;
    return p->source != NONE;
}

static bool add(struct bytes *dst, struct bytes delta)
{
    if (UINT64_MAX - dst->up < delta.up || UINT64_MAX - dst->down < delta.down) return false;
    dst->up += delta.up;
    dst->down += delta.down;
    return true;
}

static bool local_text(time_t t, char *buf, size_t size, const char *fmt)
{
    struct tm tm;
    buf[0] = 0;
    return t > 0 && localtime_r(&t, &tm) && strftime(buf, size, fmt, &tm);
}

// Never infer earlier usage from the hardware's since-boot totals. A changed
// device, source, clock or failed read invalidates the corresponding delta.
// Track daily contributions of removed ports until the local date changes.
static void advance(struct meter *m, const struct sample *s, time_t now, int64_t mono)
{
    char date[16], stamp[16];
    if (!local_text(now, date, sizeof(date), "%Y-%m-%d") ||
        !local_text(now, stamp, sizeof(stamp), "%H:%M:%S")) return;
    bool first = !m->tick;
    bool newday = strcmp(m->date, date) != 0;
    int64_t elapsed = mono - m->monotonic;
    bool jump = !first && (elapsed <= 0 || elapsed > INTERVAL * 2 ||
        llabs((int64_t)now - m->tick - elapsed) > 3);
    bool gap = s->missing || jump || s->n == 0;
    bool any = false, added = false;
    if (newday) {
        m->day = (struct bytes){0};
        m->gaps = 0;
        m->gap = m->degraded = m->valid = false;
        m->day_since = 0;
        m->partial = jump || strcmp(stamp, "00:00:00");
        strcpy(m->date, date);
        unsigned n = 0;
        for (unsigned i = 0; i < m->n; ++i)
            if (m->ports[i].prev.source) m->ports[n++] = (struct total){.prev=m->ports[i].prev};
        m->n = n;
    }
    bool seen[PORTS] = {0};
    for (unsigned i = 0; i < s->n; ++i) {
        const struct reading *r = &s->ports[i];
        unsigned j = 0;
        while (j < m->n && strcmp(m->ports[j].prev.name, r->name)) ++j;
        if (j == PORTS) { gap = true; continue; }
        if (j == m->n) m->ports[m->n++] = (struct total){0};
        struct total *t = &m->ports[j];
        struct reading *p = &t->prev;
        seen[j] = true;
        if (r->source == NETDEV) m->degraded = true;
        if (!r->source) gap = true;
        else {
            any = true;
            t->source = r->source;
            if (p->source && p->index == r->index && p->source == r->source &&
                r->raw.up >= p->raw.up && r->raw.down >= p->raw.down && !jump) {
                struct bytes delta = {r->raw.up - p->raw.up, r->raw.down - p->raw.down};
                if (!add(&m->lifetime, delta)) m->overflow = true;
                // The interval crossing midnight belongs to neither daily
                // total with certainty. Preserve it only in lifetime.
                if (!newday) {
                    if (!add(&m->day, delta) || !add(&t->day, delta)) m->overflow = true;
                    added = true;
                }
            } else if (!first) gap = true;
        }
        *p = *r;
    }
    for (unsigned i = 0; i < m->n; ++i) {
        if (!seen[i] && m->ports[i].prev.source) {
            gap = true;
            m->ports[i].prev.source = NONE;
        }
    }
    if (gap) {
        if (!m->gap && m->gaps < UINT_MAX) ++m->gaps;
        m->partial = true;
    }
    m->gap = gap;
    if (any && !m->since) m->since = now;
    if (any && !m->day_since) m->day_since = now;
    if (added) m->last = now;
    m->valid = added && !m->overflow;
    m->tick = now;
    m->monotonic = mono;
}

static void format(FILE *f, const struct meter *m)
{
    char first[8], last[8], since[8];
    if (m->valid) {
        local_text(m->day_since, first, sizeof(first), "%H:%M");
        local_text(m->last, last, sizeof(last), "%H:%M");
        local_text(m->since, since, sizeof(since), "%H:%M");
    } else first[0] = last[0] = since[0] = 0;
    fprintf(f, "{\"supported\":true,\"running\":true,\"available\":%s,"
            "\"interval\":%d,\"day\":\"%s\",\"day_since\":%jd,\"since\":%jd,\"last\":%jd,"
            "\"day_since_hm\":\"%s\",\"since_hm\":\"%s\",\"last_hm\":\"%s\","
            "\"gaps\":%u,\"partial\":%s,\"degraded\":%s,",
            boolean(m->valid), INTERVAL, m->valid ? m->date : "",
            (intmax_t)(m->valid ? m->day_since : 0), (intmax_t)(m->valid ? m->since : 0),
            (intmax_t)(m->valid ? m->last : 0), first, since, last, m->gaps,
            boolean(m->partial), boolean(m->degraded));
    if (m->valid) fprintf(f, "\"up_bytes\":\"%" PRIu64 "\",\"down_bytes\":\"%" PRIu64 "\","
            "\"since_up_bytes\":\"%" PRIu64 "\",\"since_down_bytes\":\"%" PRIu64 "\",",
            m->day.up, m->day.down, m->lifetime.up, m->lifetime.down);
    fputs("\"ports\":[", f);
    bool comma = false;
    for (unsigned i = 0; i < m->n && m->valid; ++i) {
        const struct total *t = &m->ports[i];
        if (!t->source) continue;
        fprintf(f, "%s{\"name\":\"%s\",\"source\":\"%s\",\"up_bytes\":\"%" PRIu64
                "\",\"down_bytes\":\"%" PRIu64 "\",\"active\":%s}", comma ? "," : "",
                t->prev.name, t->source == SWITCH ? "switch" : "netdev", t->day.up, t->day.down,
                boolean(t->prev.source != NONE));
        comma = true;
    }
    fputs("]}\n", f);
}

static bool publish(const struct meter *m)
{
    FILE *f = fopen(SNAP ".tmp", "w");
    if (!f) return false;
    format(f, m);
    bool ok = !ferror(f);
    if (fclose(f) || !ok || rename(SNAP ".tmp", SNAP)) {
        unlink(SNAP ".tmp");
        return false;
    }
    return true;
}

static void status(void)
{
    struct stat st;
    int fd = open(LOCK, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    bool running = fd >= 0 && flock(fd, LOCK_SH | LOCK_NB) == -1 && errno == EWOULDBLOCK;
    if (running) {
        int file = open(SNAP, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
        char buf[4096], day[16], current[16];
        time_t now = time(NULL);
        if (file >= 0 && !fstat(file, &st) && S_ISREG(st.st_mode) &&
            st.st_size > 0 && st.st_size < (off_t)sizeof(buf) && now >= st.st_mtime &&
            now - st.st_mtime <= INTERVAL * 2 &&
            local_text(st.st_mtime, day, sizeof(day), "%Y-%m-%d") &&
            local_text(now, current, sizeof(current), "%Y-%m-%d") && !strcmp(day, current) &&
            read(file, buf, sizeof(buf)) == st.st_size) {
            buf[st.st_size] = 0;
            fputs(buf, stdout);
            close(file);
            close(fd);
            return;
        }
        if (file >= 0) close(file);
    }
    if (fd >= 0) close(fd);
    printf("{\"supported\":true,\"running\":%s,\"available\":false,\"partial\":true,"
           "\"day\":\"\",\"since_hm\":\"\",\"day_since_hm\":\"\",\"last_hm\":\"\",\"ports\":[]}\n",
           boolean(running));
}

static volatile sig_atomic_t quit;
static void stop(int sig) { (void)sig; quit = 1; }

static int run(void)
{
    static struct meter m;
    struct sample sample = {0};
    int fd = open(LOCK, O_WRONLY | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (fd < 0 || flock(fd, LOCK_EX | LOCK_NB)) return 1;
    unlink(SNAP);
    signal(SIGTERM, stop);
    signal(SIGINT, stop);
    int sock = socket(AF_INET, SOCK_DGRAM | SOCK_CLOEXEC, 0);
    int64_t rescan = 0;
    while (!quit) {
        struct timespec ts;
        if (clock_gettime(CLOCK_MONOTONIC, &ts)) return 1;
        if (ts.tv_sec >= rescan) {
            if (!discover(&sample)) sample = (struct sample){0};
            rescan = ts.tv_sec + (sample.n ? REFRESH : INTERVAL);
        }
        for (unsigned i = 0; i < sample.n; ++i)
            if (!sample_port(sock, &sample.ports[i])) rescan = 0;
        if (clock_gettime(CLOCK_MONOTONIC, &ts)) return 1;
        time_t now = time(NULL);
        advance(&m, &sample, now, ts.tv_sec);
        if (!publish(&m)) unlink(SNAP);
        // Align ticks to the router's wall clock to take a midnight baseline.
        if (!quit) sleep(INTERVAL - (unsigned)(now % INTERVAL));
    }
    unlink(SNAP);
    if (sock >= 0) close(sock);
    close(fd);
    return 0;
}

int main(int argc, char **argv)
{
    umask(077);
    if (argc != 3 || (strcmp(argv[1], "--run") && strcmp(argv[1], "--status"))) return 2;
    if (chdir(argv[2])) {
        if (!strcmp(argv[1], "--run")) return 1;
        puts("{\"supported\":true,\"running\":false,\"available\":false,\"ports\":[]}");
        return 0;
    }
    if (!strcmp(argv[1], "--status")) { status(); return 0; }
    return run();
}
