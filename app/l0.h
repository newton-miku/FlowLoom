/* SPDX-License-Identifier: GPL-2.0-only */
/* Private helpers for flowloomd. Memory is sampled at configuration, start
 * on a fresh browse view and every 30 seconds during a lease, never per flow. */
#ifndef FLOWLOOM_L0_H
#define FLOWLOOM_L0_H

#define MAX_DETAIL_ROWS 16384u
#define VIEW_TIMEOUT 300u
struct l0_info {
    u64 total_kib, available_kib;
    unsigned recommended, maximum;
    int critical;
};

static struct l0_info l0_plan(u64 total, u64 available, int present)
{
    struct l0_info info = {total, available, LEGACY_ROWS, LEGACY_ROWS, 0};
    if (!present || !total || available > total) return info;
    info.critical = available < 8u * 1024u;
    if (available < 32u * 1024u) return info;
    /* Include room for the live ring and three concurrent browse views.
     * Keep the smallest devices at 256 unless explicitly configured. */
    static const struct { unsigned total, available, rows; } levels[] = {
        {192, 48, 512}, {192, 80, 1024}, {384, 128, 2048},
        {768, 192, 4096}, {768, 384, 8192}, {1536, 768, 16384}
    };
    for (unsigned i = 0; i < sizeof(levels) / sizeof(levels[0]); ++i)
        if (total >= levels[i].total * 1024u && available >= levels[i].available * 1024u)
            info.recommended = levels[i].rows;
    info.maximum = info.recommended < MAX_DETAIL_ROWS ? info.recommended * 2u : MAX_DETAIL_ROWS;
    return info;
}

#ifndef _WIN32
static int l0_kib(const char *line, const char *label, u64 *out)
{
    const char *p = line, *end = line + strlen(line);
    if (strncmp(p, label, strlen(label))) return 0;
    p += strlen(label);
    ev_spaces(&p, end);
    u64 value;
    if (!ev_uint(&p, end, &value)) return 0;
    ev_spaces(&p, end);
    if (strcmp(p, "kB\n") && strcmp(p, "kB")) return 0;
    *out = value;
    return 1;
}
#endif

static struct l0_info l0_memory(void)
{
#ifdef _WIN32
    MEMORYSTATUSEX mem = {0};
    mem.dwLength = sizeof(mem);
    if (!GlobalMemoryStatusEx(&mem)) return l0_plan(0, 0, 0);
    return l0_plan(mem.ullTotalPhys / 1024, mem.ullAvailPhys / 1024, 1);
#else
    FILE *in = fopen("/proc/meminfo", "r");
    u64 total = 0, available = 0;
    int have_total = 0, have_available = 0;
    if (in) {
        char line[128];
        while ((!have_total || !have_available) && fgets(line, sizeof(line), in)) {
            have_total |= l0_kib(line, "MemTotal:", &total);
            have_available |= l0_kib(line, "MemAvailable:", &available);
        }
        fclose(in);
    }
    return l0_plan(total, available, have_total && have_available);
#endif
}

static void print_l0_info(void)
{
    struct l0_info info = l0_memory();
    printf("{\"recommended\":%u,\"max\":%u,\"total_kib\":%llu,"
           "\"available_kib\":%llu,\"row_bytes\":%u,\"max_interfaces\":%u,"
           "\"browse_views\":%u,\"hour_bytes\":%u}\n",
           info.recommended, info.maximum, info.total_kib, info.available_kib,
           (unsigned)sizeof(struct detail), FL_INTERFACES, PAGE_VIEWS,
           (unsigned)(sizeof(struct hour_bucket) * HOUR_BUCKETS));
}

static int parse_detail_rows(const char *value, unsigned *out)
{
    if (!strcmp(value, "auto")) { *out = 0; return 1; }
    const char *end = value + strlen(value);
    u64 n;
    if (!ev_uint(&value, end, &n) || value != end || n < LEGACY_ROWS ||
        n > MAX_DETAIL_ROWS || (n & (n - 1u))) return 0;
    *out = (unsigned)n;
    return 1;
}

static unsigned detail_count(const struct state *s)
{
    return s->last_record < s->detail_capacity ? (unsigned)s->last_record : s->detail_capacity;
}

/* Sequence numbers start at one, with no holes until eviction. */
static unsigned row_slot(const struct state *s, u64 seq)
{
    return (unsigned)(seq - 1u) & (s->detail_capacity - 1u);
}

static unsigned detail_plan(const struct state *s, struct l0_info info)
{
    if (!s->detail_requested) return info.recommended;
    return s->detail_requested > info.maximum ? info.maximum : s->detail_requested;
}

static void wipe(void *ptr, size_t n)
{
    volatile unsigned char *p = ptr;
    while (n--) *p++ = 0;
}

static void clear_page_snapshot(struct page_view *view)
{
    if (view->rows) {
        wipe(view->rows, sizeof(*view->rows) * view->count);
        free(view->rows);
    }
    memset(view, 0, sizeof(*view));
}

#include "history.h"

static void clear_detail(struct state *s)
{
    history_clear(s);
    for (unsigned i = 0; i < PAGE_VIEWS; ++i) clear_page_snapshot(&s->pages[i]);
    wipe(s->hours, sizeof(s->hours));
    s->hour_last = 0;
    if (s->rows) {
        /* Until the first wrap, untouched calloc pages contain no data.
         * Don't fault those pages in when reclaiming under memory pressure. */
        wipe(s->rows, sizeof(*s->rows) * detail_count(s));
        free(s->rows);
        s->rows = NULL;
    }
    s->detail_error = "";
    s->last_record = s->overwritten = s->detail_end = 0;
    s->detail_dirty = 1;
    s->detail_epoch[0] = 0;
    ++s->generation;
}

static int start_detail(struct state *s, u64 seconds)
{
    if (remaining(s) && s->rows) {
        s->detail_end = s->now + seconds;
        return 1;
    }
    clear_detail(s);
    struct l0_info info = l0_memory();
    unsigned plan = detail_plan(s, info);
    s->detail_capacity = plan;
    for (unsigned n = plan; !info.critical && n >= LEGACY_ROWS; n /= 2) {
        s->rows = calloc(n, sizeof(*s->rows));
        if (!s->rows) continue;
        s->detail_capacity = n;
        history_start(s, info);
        if (n < plan || n < s->detail_requested) s->detail_error = "reduced";
        s->detail_end = s->now + seconds;
        s->next_memory_check = s->now + 30;
#ifdef _WIN32
        u64 boot = now_ms();
        unsigned long pid = (unsigned long)GetCurrentProcessId();
#else
        u64 boot = monotonic_ns();
        unsigned long pid = (unsigned long)getpid();
#endif
        snprintf(s->detail_epoch, sizeof(s->detail_epoch), "%llu-%lu-%u",
                 boot, pid, s->generation);
        return 1;
    }
    s->detail_error = "memory";
    return 0;
}

#ifndef _WIN32
static void check_detail_memory(struct state *s)
{
    if (!s->rows) return;
    for (unsigned i = 0; i < PAGE_VIEWS; ++i)
        if (s->pages[i].rows && s->now - s->pages[i].last_used >= VIEW_TIMEOUT)
            clear_page_snapshot(&s->pages[i]);
    if (s->now < s->next_memory_check) return;
    s->next_memory_check = s->now + 30;
    struct l0_info info = l0_memory();
    if (info.critical) {
        clear_detail(s);
        s->detail_error = "memory";
    } else if (info.total_kib && info.available_kib < 16u * 1024u) {
        for (unsigned i = 0; i < PAGE_VIEWS; ++i) clear_page_snapshot(&s->pages[i]);
    }
}
#endif
#endif
