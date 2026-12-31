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

static int valid_host_byte(unsigned c)
{
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
           (c >= '0' && c <= '9') || c == '-' || c == '.' || c == ':';
}

static int normalize_host(const uint8_t *in, size_t n,
                          char out[FLOWLOOM_MAX_HOST + 1u])
{
    size_t i;
    while (n != 0u && in[n - 1u] == '.') {
        --n;
    }
    if (n == 0u || n > FLOWLOOM_MAX_HOST) {
        return 0;
    }
    for (i = 0u; i < n; ++i) {
        unsigned c = in[i];
        if (c >= 128u || !valid_host_byte(c)) {
            return 0;
        }
        out[i] = (char)tolower((int)(unsigned char)c);
    }
    out[n] = '\0';
    if (out[0] == '.' || out[n - 1u] == '.' || strstr(out, "..") != NULL) {
        return 0;
    }
    return 1;
}

static void reset_result(struct flowloom_result *out)
{
    memset(out, 0, sizeof(*out));
    out->status = FLOWLOOM_PENDING;
    out->reason = FLOWLOOM_REASON_NONE;
}

/* The input contains exactly one complete Handshake message. */
static int parse_tls_client_hello(const uint8_t *b, size_t n,
                                  char host[FLOWLOOM_MAX_HOST + 1u],
                                  uint16_t *reason)
{
    const uint8_t *p = b + 4u, *end = b + n;
    uint16_t cipher_len, extension_len;
    int found = 0;
    if (b[0] != 1u || read_be24(b + 1u) != n - 4u) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    if ((size_t)(end - p) < 2u + 32u + 1u) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    p += 2u + 32u;
    if ((size_t)(end - p) < (size_t)1u + 2u) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    if ((size_t)(end - p) < (size_t)p[0] + 3u) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    p += 1u + p[0];
    cipher_len = read_be16(p);
    p += 2u;
    if ((size_t)(end - p) < (size_t)cipher_len + 1u) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    p += cipher_len;
    if ((size_t)(end - p) < (size_t)1u + 2u) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    if ((size_t)(end - p) < (size_t)p[0] + 3u) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    p += 1u + p[0];
    extension_len = read_be16(p);
    p += 2u;
    if ((size_t)(end - p) != extension_len) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    end = p + extension_len;
    while (p < end) {
        uint16_t type;
        uint16_t length;
        if ((size_t)(end - p) < 4u) {
            *reason = FLOWLOOM_REASON_MALFORMED;
            return -1;
        }
        type = read_be16(p);
        length = read_be16(p + 2u);
        p += 4u;
        if ((size_t)(end - p) < length) {
            *reason = FLOWLOOM_REASON_MALFORMED;
            return -1;
        }
        if (type == 0xfe0du) {
            *reason = FLOWLOOM_REASON_ECH;
            return -2;
        }
        if (type == 0u && found) {
            *reason = FLOWLOOM_REASON_MALFORMED;
            return -1;
        }
        if (type == 0u && !found) {
            const uint8_t *q;
            const uint8_t *qe;
            uint16_t list_len;
            if (length < 2u) {
                *reason = FLOWLOOM_REASON_MALFORMED;
                return -1;
            }
            list_len = read_be16(p);
            if ((size_t)list_len > (size_t)length - 2u) {
                *reason = FLOWLOOM_REASON_MALFORMED;
                return -1;
            }
            q = p + 2u;
            qe = q + list_len;
            while (q < qe) {
                uint8_t name_type;
                uint16_t name_len;
                if ((size_t)(qe - q) < 3u) {
                    *reason = FLOWLOOM_REASON_MALFORMED;
                    return -1;
                }
                name_type = q[0];
                name_len = read_be16(q + 1u);
                q += 3u;
                if ((size_t)(qe - q) < name_len) {
                    *reason = FLOWLOOM_REASON_MALFORMED;
                    return -1;
                }
                if (name_type != 0u) {
                    q += name_len;
                    continue;
                }
                if (found || !normalize_host(q, name_len, host)) {
                    *reason = FLOWLOOM_REASON_MALFORMED;
                    return -1;
                }
                found = 1;
                q += name_len;
            }
        }
        p += length;
    }
    return found ? 1 : 0;
}

/* Return the payload length of a complete, nonempty handshake record. */
static int tls_record(const uint8_t *b, size_t n, uint16_t *reason)
{
    if (n < 5u) return 0;
    uint16_t size = read_be16(b + 3u);
    if (b[0] != 22u || b[1] != 3u || b[2] < 1u || b[2] > 3u || !size) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    return size > n - 5u ? 0 : size;
}

/* Only a split ClientHello needs scratch storage. A handshake header
 * can itself straddle records. The input prefix already bounds the total
 * number of bytes and records. Never parse an incomplete extension list. */
static int parse_split_hello(const uint8_t *b, size_t n,
                             char host[FLOWLOOM_MAX_HOST + 1u], uint16_t *reason)
{
    uint8_t hello[FLOWLOOM_MAX_HANDSHAKE];
    size_t copied = 0;
    while (n) {
        int size = tls_record(b, n, reason);
        if (size <= 0) return size;
        if ((size_t)size > sizeof(hello) - copied) return 0;
        memcpy(hello + copied, b + 5u, (size_t)size);
        copied += (size_t)size;
        if (copied >= 4u && copied >= 4u + read_be24(hello + 1u))
            return parse_tls_client_hello(hello, copied, host, reason);
        b += 5u + size;
        n -= 5u + size;
    }
    return 0;
}

static int parse_tls_sni(const uint8_t *b, size_t n,
                         char host[FLOWLOOM_MAX_HOST + 1u], uint16_t *reason)
{
    int size = tls_record(b, n, reason);
    if (size <= 0) return size;
    if (b[5] != 1u) {
        *reason = FLOWLOOM_REASON_MALFORMED;
        return -1;
    }
    if (size >= 4 && (uint32_t)size >= 4u + read_be24(b + 6u))
        return parse_tls_client_hello(b + 5u, (size_t)size, host, reason);
    if (n == 5u + (size_t)size) return 0;
    return parse_split_hello(b, n, host, reason);
}

/* Return 1 for a complete Host, 0 for more bytes, -1 malformed. */
static int parse_http_host(const uint8_t *b, size_t n,
                           char host[FLOWLOOM_MAX_HOST + 1u], uint16_t *reason)
{
    size_t header_end = 0u;
    size_t line = 0u;
    int seen_host = 0;
    size_t i;

    /* Validate the request line before scanning headers. Only origin-form
     * HTTP/1.1 requests are accepted. CONNECT and absolute URIs are excluded. */
    size_t first_end = 0u;
    for (i = 0u; i + 1u < n; ++i) {
        if (b[i] == '\r' && b[i + 1u] == '\n') { first_end = i; break; }
    }
    if (!first_end || first_end > 4096u) { return 0; }
    size_t sp1 = 0u, sp2 = 0u;
    while (sp1 < first_end && b[sp1] != ' ') ++sp1;
    if (!sp1 || sp1 == first_end || (sp1 == 7u && memcmp(b, "CONNECT", 7u) == 0)) {
        *reason = FLOWLOOM_REASON_MALFORMED; return -1;
    }
    sp2 = sp1 + 1u;
    while (sp2 < first_end && b[sp2] != ' ') ++sp2;
    if (sp2 <= sp1 + 1u || sp2 == first_end || b[sp1 + 1u] != '/' ||
        sp2 + 9u != first_end || memcmp(b + first_end - 8u, "HTTP/1.1", 8u) != 0) {
        *reason = FLOWLOOM_REASON_MALFORMED; return -1;
    }
    for (i = 0u; i < first_end; ++i) if (b[i] < 0x20u && b[i] != '\t') {
        *reason = FLOWLOOM_REASON_MALFORMED; return -1;
    }
    for (i = 3u; i < n; ++i) {
        if (b[i - 3u] == '\r' && b[i - 2u] == '\n' &&
            b[i - 1u] == '\r' && b[i] == '\n') {
            header_end = i + 1u;
            break;
        }
    }
    if (header_end == 0u) {
        return 0;
    }
    while (line < header_end) {
        size_t end = line;
        size_t colon;
        while (end + 1u < header_end && !(b[end] == '\r' && b[end + 1u] == '\n')) {
            ++end;
        }
        if (end == line) {
            line += 2u;
            continue;
        }
        colon = line;
        while (colon < end && b[colon] != ':') {
            ++colon;
        }
        if (colon == end) {
            if (line == 0u) {
                line = end + 2u;
                continue;
            }
            *reason = FLOWLOOM_REASON_MALFORMED;
            return -1;
        }
        if (colon - line == 4u &&
            tolower((int)(unsigned char)b[line]) == 'h' &&
            tolower((int)(unsigned char)b[line + 1u]) == 'o' &&
            tolower((int)(unsigned char)b[line + 2u]) == 's' &&
            tolower((int)(unsigned char)b[line + 3u]) == 't') {
            size_t value = colon + 1u;
            size_t value_end = end;
            size_t port_colon;
            int numeric_port = 1;
            if (seen_host) {
                *reason = FLOWLOOM_REASON_MALFORMED;
                return -1;
            }
            seen_host = 1;
            while (value < value_end && (b[value] == ' ' || b[value] == '\t')) {
                ++value;
            }
            while (value_end > value &&
                   (b[value_end - 1u] == ' ' || b[value_end - 1u] == '\t')) {
                --value_end;
            }
            if (value == value_end) {
                *reason = FLOWLOOM_REASON_MALFORMED;
                return -1;
            }
            port_colon = value_end;
            while (port_colon > value && b[port_colon - 1u] != ':') {
                --port_colon;
            }
            if (port_colon > value && port_colon < value_end - 1u) {
                size_t j;
                for (j = port_colon; j < value_end; ++j) {
                    if (!isdigit((int)(unsigned char)b[j])) {
                        numeric_port = 0;
                        break;
                    }
                }
                if (numeric_port) {
                    value_end = port_colon - 1u;
                }
            }
            if (!normalize_host(b + value, value_end - value, host)) {
                *reason = FLOWLOOM_REASON_MALFORMED;
                return -1;
            }
        }
        line = end + 2u;
    }
    return seen_host ? 1 : 0;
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
    if (offset >= FLOWLOOM_MAX_HANDSHAKE || len > FLOWLOOM_MAX_HANDSHAKE - offset) {
        e->finished = 1u;
        e->conflict = 0u;
        return FLOWLOOM_UNKNOWN;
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
    char host[FLOWLOOM_MAX_HOST + 1u] = {0};
    uint16_t reason = FLOWLOOM_REASON_NONE;
    uint8_t protocol;
    int parsed;
    unsigned i;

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
    for (i = 0u; i < e->max_end; ++i) {
        if (!byte_present(e, i)) {
            out->reason = FLOWLOOM_REASON_TRUNCATED;
            return out->status;
        }
    }
    protocol = e->protocol_hint;
    parsed = 0;
    if (protocol == FLOWLOOM_PROTO_NONE || protocol == FLOWLOOM_PROTO_TLS) {
        parsed = parse_tls_sni(e->bytes, e->max_end, host, &reason);
        protocol = FLOWLOOM_PROTO_TLS;
    }
    if (parsed == 0 &&
        (e->protocol_hint == FLOWLOOM_PROTO_NONE || e->protocol_hint == FLOWLOOM_PROTO_HTTP)) {
        memset(host, 0, sizeof(host));
        parsed = parse_http_host(e->bytes, e->max_end, host, &reason);
        protocol = FLOWLOOM_PROTO_HTTP;
    }
    out->protocol = protocol;
    out->evidence = (protocol == FLOWLOOM_PROTO_TLS) ? DIDX_TLS_TCP : DIDX_HTTP_TCP;
    if (parsed == -2) {
        out->status = FLOWLOOM_UNKNOWN;
        out->reason = reason;
        return out->status;
    }
    if (parsed < 0) {
        out->status = FLOWLOOM_UNKNOWN;
        out->reason = reason == FLOWLOOM_REASON_NONE ? FLOWLOOM_REASON_MALFORMED : reason;
        return out->status;
    }
    if (parsed == 0) {
        out->reason = FLOWLOOM_REASON_TRUNCATED;
        return out->status;
    }
    (void)memcpy(out->host, host, sizeof(out->host));
    out->learnable = 1u;
    if (e->rules == NULL) {
        out->status = FLOWLOOM_IDENTIFIED;
        return out->status;
    }
    {
        struct didx_result match = {0};
        int query = didx_lookup(e->rules, host, strlen(host), out->evidence, e->port, &match);
        if (query == DIDX_HIT) {
            out->status = FLOWLOOM_IDENTIFIED;
            out->app_id = match.app_id;
            out->rule_id = match.rule_id;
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
    e->finished = 1u;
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

