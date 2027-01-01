#include "flowloom_engine.h"
#include <ctype.h>
#include <string.h>

static uint16_t read_be16(const uint8_t *p)
{
    return (uint16_t)(((uint16_t)p[0] << 8u) | (uint16_t)p[1]);
}

static uint32_t read_be24(const uint8_t *p)
{
    return ((uint32_t)p[0] << 16u) | ((uint32_t)p[1] << 8u) | (uint32_t)p[2];
}

static int byte_present(const struct flowloom_engine *e, unsigned n)
{
    return (e->present[n >> 3u] >> (n & 7u)) & 1u;
}

static void mark_present(struct flowloom_engine *e, unsigned n)
{
    e->present[n >> 3u] |= (uint8_t)(1u << (n & 7u));
}

/* Called for a nonempty, entirely new range. Preserve any surrounding bits
 * in the first and last byte, including those belonging to later fragments. */
static void copy_range(struct flowloom_engine *e, unsigned start,
                       const uint8_t *data, unsigned length)
{
    unsigned end = start + length;
    unsigned first = start / 8u, last = (end - 1u) / 8u;
    uint8_t left = (uint8_t)(0xffu << (start % 8u));
    uint8_t right = (uint8_t)(0xffu >> (7u - (end - 1u) % 8u));
    memmove(e->bytes + start, data, length);
    if (first == last) {
        e->present[first] |= left & right;
    } else {
        e->present[first] |= left;
        memset(e->present + first + 1u, 0xff, last - first - 1u);
        e->present[last] |= right;
    }
    if (end > e->max_end) e->max_end = (uint16_t)end;
}

/* Test runs of bitmap bytes in native words. memcpy permits unaligned
 * accesses on targets that would trap on a cast to a uint64_t pointer. */
static int bitmap_run(const uint8_t *p, unsigned size, uint8_t value)
{
    uint64_t expected = value ? UINT64_MAX : 0;
    while (size >= sizeof(expected)) {
        uint64_t word;
        memcpy(&word, p, sizeof(word));
        if (word != expected) return 0;
        p += sizeof(word);
        size -= sizeof(word);
    }
    while (size--) if (*p++ != value) return 0;
    return 1;
}

/* Return 0 for an empty range, 1 for a repeat, -1 for mixed coverage. */
static int range_coverage(const struct flowloom_engine *e, unsigned start, unsigned len)
{
    unsigned end = start + len;
    unsigned first = start / 8u, last = (end - 1u) / 8u;
    uint8_t left = (uint8_t)(0xffu << (start % 8u));
    uint8_t right = (uint8_t)(0xffu >> (7u - (end - 1u) % 8u));
    int seen = byte_present(e, start);
    uint8_t expected = seen ? 0xffu : 0;
    if (first == last)
        return ((e->present[first] ^ expected) & left & right) ? -1 : seen;
    if (((e->present[first] ^ expected) & left) ||
        ((e->present[last] ^ expected) & right) ||
        !bitmap_run(e->present + first + 1u, last - first - 1u, expected)) return -1;
    return seen;
}

static int prefix_complete(const struct flowloom_engine *e)
{
    unsigned n = e->max_end / 8u, tail = e->max_end % 8u;
    if (!bitmap_run(e->present, n, 0xffu)) return 0;
    return !tail || e->present[n] == (1u << tail) - 1u;
}

/* Nonzero states seal the prefix. A rejected suffix must never let a
 * subsequent finish() reclassify an earlier, apparently valid hostname. */
enum { FINISHED = 1, OVER_BUDGET = 2 };

static void reset_result(struct flowloom_result *out)
{
    memset(out, 0, sizeof(*out));
    out->status = FLOWLOOM_PENDING;
    out->reason = FLOWLOOM_REASON_NONE;
}

/* Preserve the query result locally until all framing checks pass. The TLS
 * name can point into a temporary buffer when the hello spans records. */
struct host_lookup {
    const struct flowloom_engine *engine;
    struct flowloom_result *result;
    struct didx_result match;
    int decision;
};

static int resolve_host(struct host_lookup *q, const uint8_t *s, size_t n)
{
    const struct flowloom_engine *e = q->engine;
    struct flowloom_result *out = q->result;
    if (!e->rules || !e->port) {
        q->decision = DIDX_MISS;
        return didx_normalize(out->host, (const char *)s, n) != 0;
    }
    unsigned evidence = out->protocol == FLOWLOOM_PROTO_TLS ? DIDX_TLS_TCP : DIDX_HTTP_TCP;
    q->decision = didx_resolve(e->rules, (const char *)s, n, evidence, e->port,
                               &q->match, out->host);
    return q->decision != DIDX_INVALID;
}

/* Parsers return 1 for a valid hostname, 0 for an incomplete prefix and
 * -1 for a terminal miss. Malformed input is the default terminal reason. */
static int parse_tls_client_hello(const uint8_t *b, size_t n,
                                  struct host_lookup *lookup,
                                  uint16_t *reason)
{
    if (n < 4u || b[0] != 1u || read_be24(b + 1u) != n - 4u) return -1;
    const uint8_t *p = b + 4u, *end = b + n;
    if ((size_t)(end - p) < 35u || p[0] != 3u || p[1] < 1u || p[1] > 3u) return -1;
    p += 34u; /* legacy_version and random */
    if (p[0] > 32u || (size_t)(end - p) < (size_t)p[0] + 3u) return -1;
    p += 1u + p[0];
    uint16_t cipher_len = read_be16(p);
    p += 2u;
    if (!cipher_len || (cipher_len & 1u) ||
        (size_t)(end - p) < (size_t)cipher_len + 1u) return -1;
    p += cipher_len;
    if (!p[0] || (size_t)(end - p) < (size_t)p[0] + 1u) return -1;
    p += 1u + p[0];
    /* Older ClientHellos can end immediately after compression methods. */
    if (p == end) {
        *reason = FLOWLOOM_REASON_NO_EVIDENCE;
        return -1;
    }
    if ((size_t)(end - p) < 2u || (size_t)(end - p) != 2u + read_be16(p)) return -1;
    p += 2u;
    const uint8_t *name = NULL;
    size_t name_len = 0;
    while (p < end) {
        if ((size_t)(end - p) < 4u) return -1;
        uint16_t type = read_be16(p), length = read_be16(p + 2u);
        p += 4u;
        if ((size_t)(end - p) < length) return -1;
        if (type == 0xfe0du) {
            *reason = FLOWLOOM_REASON_ECH;
            return -1;
        }
        if (type == 0u) {
            /* Exactly one host_name. Reject trailing bytes, duplicates and
             * trailing dots. Delay publishing until all extensions are read. */
            if (name || length < 6u || read_be16(p) != length - 2u ||
                p[2] != 0u || read_be16(p + 3u) != length - 5u ||
                p[length - 1u] == '.') return -1;
            name = p + 5u;
            name_len = length - 5u;
        }
        p += length;
    }
    if (!name) {
        *reason = FLOWLOOM_REASON_NO_EVIDENCE;
        return -1;
    }
    return resolve_host(lookup, name, name_len) ? 1 : -1;
}

/* Distinguish an impossible TLSPlaintext length from a valid record that
 * cannot fit in the per-flow inspection budget, even before its body arrives. */
static int tls_record(const uint8_t *b, size_t n, size_t remaining, uint16_t *reason)
{
    if (n < 5u) return 0;
    uint16_t size = read_be16(b + 3u);
    if (b[0] != 22u || b[1] != 3u || b[2] < 1u || b[2] > 3u ||
        !size || size > 16384u) return -1;
    if (5u + size > remaining) {
        *reason = FLOWLOOM_REASON_BUDGET;
        return -1;
    }
    return size > n - 5u ? 0 : size;
}

/* Only a split ClientHello needs scratch storage. Each record consumes
 * five bytes of the same budget, even when it splits the handshake header. */
static int parse_split_hello(const uint8_t *b, size_t n,
                             struct host_lookup *lookup, uint16_t *reason)
{
    uint8_t hello[FLOWLOOM_MAX_HANDSHAKE];
    size_t copied = 0, remaining = sizeof(hello);
    while (n) {
        int size = tls_record(b, n, remaining, reason);
        if (size <= 0) return size;
        memcpy(hello + copied, b + 5u, (size_t)size);
        copied += (size_t)size;
        remaining -= 5u + size;
        if (copied >= 4u) {
            size_t total = 4u + read_be24(hello + 1u);
            if (total <= copied)
                return parse_tls_client_hello(hello, copied, lookup, reason);
            if (total - copied + 5u > remaining) {
                *reason = FLOWLOOM_REASON_BUDGET;
                return -1;
            }
        }
        b += 5u + size;
        n -= 5u + size;
    }
    return 0;
}

static int parse_tls_sni(const uint8_t *b, size_t n,
                         struct host_lookup *lookup, uint16_t *reason)
{
    int size = tls_record(b, n, FLOWLOOM_MAX_HANDSHAKE, reason);
    if (size <= 0) return size;
    if (b[5] != 1u) return -1;
    if (size >= 4) {
        size_t total = 4u + read_be24(b + 6u);
        if (total <= (size_t)size)
            return parse_tls_client_hello(b + 5u, (size_t)size, lookup, reason);
        if (total + 10u > FLOWLOOM_MAX_HANDSHAKE) {
            *reason = FLOWLOOM_REASON_BUDGET;
            return -1;
        }
    }
    if (n == 5u + (size_t)size) return 0;
    return parse_split_hello(b, n, lookup, reason);
}

static int http_token(uint8_t c)
{
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
           (c >= '0' && c <= '9') || (c && strchr("!#$%&'*+-.^_`|~", c));
}

static int http_authority(const uint8_t *value, const uint8_t *end,
                          struct host_lookup *lookup)
{
    while (value < end && (*value == ' ' || *value == '\t')) ++value;
    while (end > value && (end[-1] == ' ' || end[-1] == '\t')) --end;
    const uint8_t *colon = memchr(value, ':', (size_t)(end - value));
    if (colon) {
        unsigned port = 0;
        for (const uint8_t *p = colon + 1u; p < end; ++p) {
            if (*p < '0' || *p > '9') return 0;
            port = port * 10u + (*p - '0');
            if (port > 65535u) return 0;
        }
        if (!port) return 0;
        end = colon;
    }
    return resolve_host(lookup, value, (size_t)(end - value));
}

/* Only HTTP/1.1 origin-form requests. Scan one line at a time so neither
 * request targets nor message bodies can supply a Host field. */
static int parse_http_host(const uint8_t *b, size_t n,
                           struct host_lookup *lookup, uint16_t *reason)
{
    size_t first_end = 0;
    while (first_end + 1u < n &&
           !(b[first_end] == '\r' && b[first_end + 1u] == '\n')) ++first_end;
    if (first_end + 1u >= n) return 0;
    size_t sp1 = 0;
    while (sp1 < first_end && b[sp1] != ' ') {
        if (!http_token(b[sp1])) return -1;
        ++sp1;
    }
    if (!sp1 || sp1 == first_end ||
        (sp1 == 7u && !memcmp(b, "CONNECT", 7u))) return -1;
    size_t sp2 = sp1 + 1u;
    while (sp2 < first_end && b[sp2] != ' ') {
        if (b[sp2] < 0x21u || b[sp2] == 0x7fu) return -1;
        ++sp2;
    }
    if (sp2 == sp1 + 1u || b[sp1 + 1u] != '/' ||
        sp2 + 9u != first_end || memcmp(b + sp2 + 1u, "HTTP/1.1", 8u)) return -1;
    int seen_host = 0;
    size_t line = first_end + 2u;
    while (line < n) {
        size_t end = line;
        while (end + 1u < n && !(b[end] == '\r' && b[end + 1u] == '\n')) {
            if ((b[end] < 0x20u && b[end] != '\t') || b[end] == 0x7fu) return -1;
            ++end;
        }
        if (end + 1u >= n) return 0;
        if (line == end) {
            if (seen_host) return 1;
            *reason = FLOWLOOM_REASON_NO_EVIDENCE;
            return -1;
        }
        size_t colon = line;
        while (colon < end && b[colon] != ':') {
            if (!http_token(b[colon])) return -1;
            ++colon;
        }
        if (colon == line || colon == end) return -1;
        if (colon - line == 4u && tolower(b[line]) == 'h' &&
            tolower(b[line + 1u]) == 'o' && tolower(b[line + 2u]) == 's' &&
            tolower(b[line + 3u]) == 't') {
            if (seen_host || !http_authority(b + colon + 1u, b + end, lookup)) return -1;
            seen_host = 1;
        }
        line = end + 2u;
    }
    return 0;
}

void flowloom_engine_init(struct flowloom_engine *e, const struct didx *rules,
                          uint8_t protocol_hint, uint16_t destination_port)
{
    if (e == NULL) {
        return;
    }
    memset(e, 0, sizeof(*e));
    e->rules = rules;
    e->protocol_hint = protocol_hint;
    e->port = destination_port;
}

int flowloom_engine_feed(struct flowloom_engine *e, uint32_t offset,
                         const void *data, size_t len, uint8_t direction)
{
    const uint8_t *p = (const uint8_t *)data;
    size_t i;
    if (e == NULL || (data == NULL && len != 0u) || direction != 0u || e->finished) {
        return FLOWLOOM_INVALID;
    }
    if (e->conflict) return FLOWLOOM_CONFLICT;
    if (offset >= FLOWLOOM_MAX_HANDSHAKE || len > FLOWLOOM_MAX_HANDSHAKE - offset) {
        e->finished = OVER_BUDGET;
        return FLOWLOOM_UNKNOWN;
    }
    if (!len) return FLOWLOOM_PENDING;
    int coverage = offset >= e->max_end ? 0 : range_coverage(e, offset, (unsigned)len);
    if (coverage == 0) {
        copy_range(e, offset, p, (unsigned)len);
        return FLOWLOOM_PENDING;
    }
    if (coverage == 1) {
        if (memcmp(e->bytes + offset, p, len)) {
            e->conflict = 1u;
            return FLOWLOOM_CONFLICT;
        }
        return FLOWLOOM_PENDING;
    }
    for (i = 0u; i < len; ++i) {
        unsigned n = offset + (unsigned)i;
        if (byte_present(e, n) && e->bytes[n] != p[i]) {
            e->conflict = 1u;
            return FLOWLOOM_CONFLICT;
        }
        e->bytes[n] = p[i];
        mark_present(e, n);
        if (n + 1u > e->max_end) {
            e->max_end = (uint16_t)(n + 1u);
        }
    }
    return FLOWLOOM_PENDING;
}

int flowloom_engine_result(const struct flowloom_engine *e, struct flowloom_result *out)
{
    struct host_lookup lookup;
    uint16_t reason = FLOWLOOM_REASON_NONE;
    uint8_t protocol;
    int parsed;

    if (e == NULL || out == NULL) {
        return FLOWLOOM_INVALID;
    }
    reset_result(out);
    out->port = e->port;
    if (e->conflict) {
        out->status = FLOWLOOM_CONFLICT;
        out->reason = FLOWLOOM_REASON_OVERLAP;
        return out->status;
    }
    if (e->finished == OVER_BUDGET) {
        out->status = FLOWLOOM_UNKNOWN;
        out->reason = FLOWLOOM_REASON_BUDGET;
        return out->status;
    }
    if (!prefix_complete(e)) {
        out->status = e->finished ? FLOWLOOM_UNKNOWN : FLOWLOOM_PENDING;
        out->reason = FLOWLOOM_REASON_TRUNCATED;
        return out->status;
    }
    protocol = e->protocol_hint;
    if (protocol == FLOWLOOM_PROTO_NONE && e->max_end)
        protocol = e->bytes[0] == 22u ? FLOWLOOM_PROTO_TLS : FLOWLOOM_PROTO_HTTP;
    out->protocol = protocol;
    lookup.engine = e;
    lookup.result = out;
    if (protocol == FLOWLOOM_PROTO_TLS)
        parsed = parse_tls_sni(e->bytes, e->max_end, &lookup, &reason);
    else if (protocol == FLOWLOOM_PROTO_HTTP)
        parsed = parse_http_host(e->bytes, e->max_end, &lookup, &reason);
    else if (protocol == FLOWLOOM_PROTO_NONE)
        parsed = 0;
    else {
        reason = FLOWLOOM_REASON_UNSUPPORTED;
        parsed = -1;
    }
    /* A malformed/duplicate HTTP field can follow a valid provisional Host.
     * Reject the entire message, including any residual name bytes. */
    if (parsed <= 0) memset(out->host, 0, sizeof(out->host));
    if (parsed < 0) {
        out->status = FLOWLOOM_UNKNOWN;
        out->reason = reason == FLOWLOOM_REASON_NONE ? FLOWLOOM_REASON_MALFORMED : reason;
        return out->status;
    }
    if (!parsed) {
        if (e->max_end == FLOWLOOM_MAX_HANDSHAKE) {
            out->status = FLOWLOOM_UNKNOWN;
            out->reason = FLOWLOOM_REASON_BUDGET;
        } else {
            out->status = e->finished ? FLOWLOOM_UNKNOWN : FLOWLOOM_PENDING;
            out->reason = FLOWLOOM_REASON_TRUNCATED;
        }
        return out->status;
    }
    out->evidence = protocol == FLOWLOOM_PROTO_TLS ? DIDX_TLS_TCP : DIDX_HTTP_TCP;
    if (e->rules == NULL) {
        out->learnable = 1u;
        out->status = FLOWLOOM_IDENTIFIED;
        return out->status;
    }
    {
        int query = lookup.decision;
        if (query == DIDX_HIT) {
            out->status = FLOWLOOM_IDENTIFIED;
            out->learnable = 1u;
            out->app_id = lookup.match.app_id;
            out->rule_id = lookup.match.rule_id;
        } else if (query == DIDX_CONFLICT) {
            out->status = FLOWLOOM_CONFLICT;
            out->reason = FLOWLOOM_REASON_RULE_CONFLICT;
            out->learnable = 0u;
        } else {
            out->status = FLOWLOOM_UNKNOWN;
            out->reason = FLOWLOOM_REASON_NO_RULE;
        }
    }
    return out->status;
}

int flowloom_engine_finish(struct flowloom_engine *e, struct flowloom_result *out)
{
    if (e == NULL || out == NULL) {
        return FLOWLOOM_INVALID;
    }
    if (!e->finished) e->finished = FINISHED;
    return flowloom_engine_result(e, out);
}

static int address_is(const uint8_t *a, uint8_t x0, uint8_t x1,
                      uint8_t x2, uint8_t x3)
{
    return a[0] == x0 && a[1] == x1 && a[2] == x2 && a[3] == x3;
}

int flowloom_endpoint_lookup(const struct flowloom_endpoint *ep,
                             struct flowloom_endpoint_result *out)
{
    if (ep == NULL || out == NULL) {
        return 0;
    }
    memset(out, 0, sizeof(*out));
    if (ep->family != 4u || ep->protocol != 17u || ep->port != 53u) {
        return 0;
    }
    if (address_is(ep->address, 119u, 29u, 29u, 29u)) {
        out->found = 1u;
        out->provider_id = 1u;
        out->provider = "Tencent DNSPod";
        return 1;
    }
    if (address_is(ep->address, 223u, 5u, 5u, 5u)) {
        out->found = 1u;
        out->provider_id = 2u;
        out->provider = "Alibaba DNS";
        return 1;
    }
    return 0;
}

const char *flowloom_reason_string(uint16_t reason)
{
    switch (reason) {
    case FLOWLOOM_REASON_NONE: return "none";
    case FLOWLOOM_REASON_NO_EVIDENCE: return "no_evidence";
    case FLOWLOOM_REASON_BUDGET: return "budget";
    case FLOWLOOM_REASON_TRUNCATED: return "truncated";
    case FLOWLOOM_REASON_MALFORMED: return "malformed";
    case FLOWLOOM_REASON_ECH: return "ech_outer_only";
    case FLOWLOOM_REASON_NO_RULE: return "no_rule";
    case FLOWLOOM_REASON_RULE_CONFLICT: return "rule_conflict";
    case FLOWLOOM_REASON_OVERLAP: return "overlap_conflict";
    case FLOWLOOM_REASON_UNSUPPORTED: return "unsupported";
    default: return "unknown";
    }
}

