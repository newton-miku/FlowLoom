/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_EVENTS_H
#define FLOWLOOM_EVENTS_H
#include "../observer/event_abi.h"
#include <stdint.h>
#include <string.h>

enum ev_event_kind { E_FRAGMENT, E_METER, E_FINAL, E_HEALTH };
enum ev_event_field {
    E_ABI, E_EVENT, E_CLIENT, E_DST, E_PROTO,
    E_SPORT, E_PORT, E_COOKIE, E_BORN, E_FAMILY,
    E_IFINDEX, E_VLAN, E_OFFSET, E_ORDINAL, E_FRAG,
    E_BYTES, E_UP, E_DOWN, E_ISSUED, E_FLAGS,
    E_DROPPED, E_PACKETS, E_TABLE_FULL, E_LIMITED,
    E_UNSUPPORTED, E_TRUNCATED, E_FRAGMENTED, E_STARTED,
    E_PID, E_REPLACED,
    E_DNS_WINDOW, E_DNS_REQUESTS, E_DNS_RESPONSES, E_DNS_MATCHED, E_DNS_TIMEOUT,
    E_DNS_AMBIGUOUS, E_DNS_FILTERED, E_DNS_MALFORMED, E_DNS_UNMATCHED, E_FIELDS
};
typedef unsigned long long ev_u64;
struct ev_event {
    enum ev_event_kind kind;
    struct fl_key key;
    ev_u64 value[E_FIELDS];
    unsigned udp_kind;
    unsigned char data[FL_PREFIX];
    unsigned len;
};
static const char *const ev_field_names[E_FIELDS] = {
    "abi","event","client","dst","proto","sport","port","cookie","born",
    "family","ifindex","vlan","offset","ordinal","fragment","bytes",
    "up_bytes","down_bytes","issued","flags","dropped","packets",
    "table_full","limited","unsupported","truncated","fragmented","started",
    "observer_pid","replaced","dns_window_ms","dns_requests","dns_responses",
    "dns_matched","dns_timeout","dns_ambiguous","dns_filtered","dns_malformed","dns_unmatched"
};
#define E_BIT(k) (1ull << (k))
static void ev_spaces(const char **p, const char *end)
{ while (*p != end && (**p == ' ' || **p == '\t')) ++*p; }
static int ev_uint(const char **p, const char *end, ev_u64 *out)
{
    ev_u64 n = 0; const char *start = *p;
    while (*p != end && **p >= '0' && **p <= '9') {
        unsigned d = (unsigned)(*(*p)++ - '0');
        if (n > (UINT64_MAX - d) / 10) return 0;
        n = n * 10 + d;
    }
    if (*p == start || (*p - start > 1 && *start == '0')) return 0;
    *out = n; return 1;
}
static int ev_string(const char **p, const char *end, char *s, size_t cap)
{
    size_t n = 0;
    if (*p == end || *(*p)++ != '"') return 0;
    while (*p != end && **p != '"') {
        unsigned char c = (unsigned char)*(*p)++;
        if (c < 32 || c > 126 || c == '\\' || n + 1 >= cap) return 0;
        s[n++] = (char)c;
    }
    if (*p == end) return 0;
    ++*p;
    s[n] = 0;
    return 1;
}
static int ev_hex(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}
static int ev_fragment(const char **p, const char *end, struct ev_event *e)
{
    if (*p == end || *(*p)++ != '"') return 0;
    while (*p != end && **p != '"') {
        if (end - *p < 2 || e->len == FL_PREFIX) return 0;
        int hi = ev_hex(*(*p)++), lo = ev_hex(*(*p)++);
        if (hi < 0 || lo < 0) return 0;
        e->data[e->len++] = (unsigned char)((hi << 4) | lo);
    }
    if (*p == end || !e->len) return 0;
    ++*p;
    return 1;
}
/* Restricted JSON parser. Unknown, duplicate, escaped and floating fields reject. */
static int ev_parse_event(const char *line, size_t len, struct ev_event *e)
{
    if (!line || !e || !len || len > FLOWLOOM_EVENT_MAX_LINE) return 0;
    const char *p = line, *end = line + len; char name[24], event[16] = "", proto[8] = "";
    char client[INET6_ADDRSTRLEN] = "", dst[INET6_ADDRSTRLEN] = "";
    ev_u64 seen = 0;
    memset(e, 0, offsetof(struct ev_event, data));
    e->len = 0;
    e->value[E_VLAN] = FL_UNTAGGED;
    if (end != p && end[-1] == '\n') --end;
    if (end != p && end[-1] == '\r') --end;
    ev_spaces(&p, end); if (p == end || *p++ != '{') return 0;
    for (;;) {
        int k = 0; ev_spaces(&p, end);
        if (!ev_string(&p, end, name, sizeof(name))) return 0;
        while (k < E_FIELDS && strcmp(name, ev_field_names[k])) ++k;
        if (k == E_FIELDS || (seen & E_BIT(k))) return 0;
        seen |= E_BIT(k); ev_spaces(&p, end);
        if (p == end || *p++ != ':') return 0;
        ev_spaces(&p, end);
        switch (k) {
        case E_EVENT: if (!ev_string(&p,end,event,sizeof(event))) return 0; break;
        case E_PROTO: if (!ev_string(&p,end,proto,sizeof(proto))) return 0; break;
        case E_CLIENT: if (!ev_string(&p,end,client,sizeof(client))) return 0; break;
        case E_DST: if (!ev_string(&p,end,dst,sizeof(dst))) return 0; break;
        case E_FRAG: if (!ev_fragment(&p,end,e)) return 0; break;
        default: if (!ev_uint(&p,end,&e->value[k])) return 0;
        }
        ev_spaces(&p,end); if (p == end) return 0;
        if (*p == '}') { ++p; break; } if (*p++ != ',') return 0;
    }
    ev_spaces(&p,end); if (p != end || e->value[E_ABI] != FLOWLOOM_EVENT_ABI) return 0;
    ev_u64 required = E_BIT(E_ABI)|E_BIT(E_EVENT);
    if (!strcmp(event,"health")) {
        e->kind = E_HEALTH;
        required |= E_BIT(E_DROPPED)|E_BIT(E_PACKETS)|
                    E_BIT(E_UP)|E_BIT(E_DOWN);
        ev_u64 optional = E_BIT(E_TABLE_FULL)|E_BIT(E_LIMITED)|
            E_BIT(E_UNSUPPORTED)|E_BIT(E_TRUNCATED)|
            E_BIT(E_FRAGMENTED)|E_BIT(E_STARTED)|
            E_BIT(E_PID)|E_BIT(E_REPLACED);
        /* A legacy observer has no DNS counters. Reject partial snapshots. */
        const ev_u64 dns = E_BIT(E_DNS_WINDOW)|E_BIT(E_DNS_REQUESTS)|
            E_BIT(E_DNS_RESPONSES)|E_BIT(E_DNS_MATCHED)|E_BIT(E_DNS_TIMEOUT)|
            E_BIT(E_DNS_AMBIGUOUS)|E_BIT(E_DNS_FILTERED)|
            E_BIT(E_DNS_MALFORMED)|E_BIT(E_DNS_UNMATCHED);
        if (seen & dns) {
            if (e->value[E_DNS_WINDOW] != FL_DNS_WINDOW_MS) return 0;
            required |= dns;
        }
        return (seen & ~optional) == required && e->value[E_PID] <= UINT32_MAX;
    }
    required |= E_BIT(E_CLIENT)|E_BIT(E_DST)|E_BIT(E_PROTO)|
        E_BIT(E_SPORT)|E_BIT(E_PORT)|E_BIT(E_COOKIE)|
        E_BIT(E_BORN);
    ev_u64 optional = E_BIT(E_FAMILY)|E_BIT(E_IFINDEX)|E_BIT(E_VLAN);
    if (!strcmp(event,"fragment")) {
        e->kind=E_FRAGMENT; required |= E_BIT(E_OFFSET)|E_BIT(E_ORDINAL)|E_BIT(E_FRAG);
        optional |= E_BIT(E_BYTES);
        if (e->value[E_OFFSET] > FL_PREFIX-e->len || !e->value[E_ORDINAL] ||
            e->value[E_ORDINAL] > FL_FRAGMENTS || strcmp(proto,"tcp")) return 0;
    } else if (!strcmp(event,"meter") || !strcmp(event,"final")) {
        e->kind = event[0]=='m' ? E_METER : E_FINAL;
        required |= E_BIT(E_UP)|E_BIT(E_DOWN)|
            E_BIT(E_ISSUED)|E_BIT(E_FLAGS);
        if (e->value[E_ISSUED] > FL_FRAGMENTS || e->value[E_FLAGS] > UINT8_MAX) return 0;
    } else return 0;
    if ((seen & ~optional) != required || !e->value[E_COOKIE] || !e->value[E_BORN] ||
        !e->value[E_SPORT] || !e->value[E_PORT] ||
        e->value[E_SPORT] > UINT16_MAX || e->value[E_PORT] > UINT16_MAX ||
        e->value[E_IFINDEX] > UINT32_MAX || (e->value[E_VLAN] > 4095 && e->value[E_VLAN] != FL_UNTAGGED)) return 0;
    struct fl_key *k=&e->key; k->proto=!strcmp(proto,"tcp")?6:!strcmp(proto,"udp")?17:0;
    k->family = strchr(client,':') ? 6 : 4;
    int af = k->family==4 ? AF_INET : AF_INET6;
    if (!k->proto || ((seen & E_BIT(E_FAMILY)) && e->value[E_FAMILY] != k->family) ||
        inet_pton(af,client,k->client)!=1 || inet_pton(af,dst,k->remote)!=1) return 0;
    k->sport=(fl_u16)e->value[E_SPORT]; k->port=(fl_u16)e->value[E_PORT];
    k->ifindex=(fl_u32)e->value[E_IFINDEX]; k->vlan=(fl_u16)e->value[E_VLAN];
    e->udp_kind = fl_udp_evidence(k, (unsigned)e->value[E_ISSUED], (unsigned)e->value[E_FLAGS]);
    return 1;
}
#endif
