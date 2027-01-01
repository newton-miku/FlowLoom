/* SPDX-License-Identifier: GPL-2.0-only */
#include "flowloom_fl.h"
#include <string.h>

enum {
    FLR_HEADER = 64, SERVICE = 104, ENDPOINT = 28, ENDPOINT_KEY = 20,
    DIDX_ENTRY = 12, DIDX_CLAUSE = 12,
    MAX_SERVICES = 4096, MAX_ENDPOINTS = 4096, MAX_RULES = 1000000
};

/* Images are byte arrays. Neither alignment nor host endianness is assumed. */
static uint32_t le16(const uint8_t *p)
{
    return p[0] | ((uint32_t)p[1] << 8);
}

static uint32_t le32(const uint8_t *p)
{
    return le16(p) | (le16(p + 2) << 16);
}

static int all_zero(const uint8_t *p, size_t n)
{
    for (size_t i = 0; i < n; ++i) if (p[i]) return 0;
    return 1;
}

/* Check canonical UTF-8, reject Unicode C0/C1 controls and require padding.
 * Continuation bytes in a non-ASCII character are not separate characters. */
static int valid_text(const uint8_t *s, size_t n, size_t cap)
{
    if (!n || n >= cap || s[0] == ' ' || s[n - 1] == ' ' ||
        !all_zero(s + n, cap - n)) return 0;
    for (size_t i = 0; i < n;) {
        uint32_t c = s[i++];
        if (c < 32 || c == 127) return 0;
        if (c < 128) continue;
        if (c < 0xc2 || c > 0xf4) return 0;
        unsigned need = c < 0xe0 ? 1 : c < 0xf0 ? 2 : 3;
        if (need > n - i ||
            (c == 0xc2 && s[i] < 0xa0) || (c == 0xe0 && s[i] < 0xa0) ||
            (c == 0xed && s[i] >= 0xa0) || (c == 0xf0 && s[i] < 0x90) ||
            (c == 0xf4 && s[i] >= 0x90)) return 0;
        while (need--) if ((s[i++] & 0xc0) != 0x80) return 0;
    }
    return 1;
}

static const uint8_t *service_record(const struct fl_rules *r, uint32_t i)
{
    return r->archive + r->service_offset + i * SERVICE;
}

static const uint8_t *endpoint_record(const struct fl_rules *r, uint32_t i)
{
    return r->archive + r->endpoint_offset + i * ENDPOINT;
}

static const uint8_t *find_service(const struct fl_rules *r, uint32_t id)
{
    if (!r || !r->archive || !id) return NULL;
    uint32_t lo = 0, hi = r->count;
    while (lo < hi) {
        uint32_t mid = lo + (hi - lo) / 2;
        const uint8_t *p = service_record(r, mid);
        uint32_t candidate = le32(p);
        if (id == candidate) return p;
        if (id < candidate) hi = mid;
        else lo = mid + 1;
    }
    return NULL;
}

static int copy_service(const uint8_t *record, struct fl_service *out)
{
    if (!out) return 0;
    memset(out, 0, sizeof(*out));
    if (!record) return 0;
    out->service_id = le32(record);
    out->learnable = record[4];
    memcpy(out->service, record + 8, record[5]);
    memcpy(out->category, record + 72, record[6]);
    return 1;
}

int fl_service_at(const struct fl_rules *r, uint32_t index, struct fl_service *out)
{
    return copy_service(r && r->archive && index < r->count ?
                        service_record(r, index) : NULL, out);
}

int fl_service_by_id(const struct fl_rules *r, uint32_t id, struct fl_service *out)
{
    return copy_service(find_service(r, id), out);
}

static int validate_catalog(const struct fl_rules *r)
{
    uint32_t last = 0;
    for (uint32_t i = 0; i < r->count; ++i) {
        const uint8_t *p = service_record(r, i);
        if (le32(p) <= last || p[4] > 1 || p[7] ||
            !valid_text(p + 8, p[5], 64) || !valid_text(p + 72, p[6], 32)) return 0;
        last = le32(p);
    }
    for (uint32_t i = 0; i < r->endpoint_count; ++i) {
        const uint8_t *p = endpoint_record(r, i);
        if ((p[0] != 4 && p[0] != 6) || (p[1] != 6 && p[1] != 17) ||
            (!p[2] && !p[3]) || (p[0] == 4 && !all_zero(p + 8, 12)) ||
            !find_service(r, le32(p + 20)) || !le32(p + 24) ||
            (i && memcmp(p - ENDPOINT, p, ENDPOINT_KEY) >= 0)) return 0;
    }
    return 1;
}

/* didx_open has already checked all offsets and the 32 clause/name limit. */
static int validate_clauses(const struct fl_rules *r)
{
    const struct didx *d = &r->file.view;
    for (uint32_t i = 0; i < d->hosts; ++i) {
        const uint8_t *entry = d->entry + i * DIDX_ENTRY;
        const uint8_t *group = d->clause + le32(entry + 4) * DIDX_CLAUSE;
        for (uint32_t j = 0; j < le16(entry + 8); ++j) {
            const uint8_t *cl = group + j * DIDX_CLAUSE;
            if (!find_service(r, le32(cl)) || !le16(cl + 8) ||
                (cl[10] != DIDX_TLS_TCP && cl[10] != DIDX_HTTP_TCP)) return 0;
            for (uint32_t k = 0; k < j; ++k) {
                const uint8_t *other = group + k * DIDX_CLAUSE;
                if (le32(cl) == le32(other) && le32(cl + 8) == le32(other + 8)) return 0;
            }
        }
    }
    return 1;
}

/* Each reference targets one record. Strictly increasing nonzero IDs over
 * exactly N references to N records prove uniqueness without a bitmap. */
static int validate_rule_ids(const struct fl_rules *r, uint32_t clauses)
{
    const uint8_t *order = endpoint_record(r, r->endpoint_count);
    uint32_t last = 0;
    for (uint32_t i = 0; i < r->rule_count; ++i) {
        uint32_t ref = le32(order + 4 * i);
        if (ref >= r->rule_count) return 0;
        uint32_t id = ref < clauses ?
            le32(r->file.view.clause + DIDX_CLAUSE * ref + 4) :
            le32(endpoint_record(r, ref - clauses) + 24);
        if (id <= last) return 0;
        last = id;
    }
    return 1;
}

static int parse_flr(struct fl_rules *r)
{
    const uint8_t *b = r->file.base;
    size_t size = r->file.size;
    if (size < FLR_HEADER || memcmp(b, "FLR1", 4) || le32(b + 4) != 1 ||
        le32(b + 8) != size || le32(b + 12) != DIDX_FLOWLOOM ||
        le32(b + 44) != SERVICE || le32(b + 48) != ENDPOINT ||
        !le32(b + 52) || le32(b + 56)) return 0;
    uint32_t services = le32(b + 16), endpoints = le32(b + 20), clauses = le32(b + 24);
    uint32_t so = le32(b + 28), eo = le32(b + 32), io = le32(b + 36), isz = le32(b + 40);
    uint64_t total = (uint64_t)clauses + endpoints;
    if (!services || services > MAX_SERVICES || endpoints > MAX_ENDPOINTS ||
        !total || total > MAX_RULES || so != FLR_HEADER ||
        (uint64_t)so + services * SERVICE != eo ||
        (uint64_t)eo + endpoints * ENDPOINT + 4 * total != io ||
        (uint64_t)io + isz != size || (!clauses != !isz) ||
        didx_crc32(b, size) != le32(b + 60)) return 0;

    if (clauses && (!didx_open(&r->file.view, b + io, isz, DIDX_FLOWLOOM) ||
                    le32(b + io + 24) != clauses)) return 0;
    r->archive = b;
    r->version = le32(b + 52);
    r->count = services;
    r->endpoint_count = endpoints;
    r->domain_count = r->file.view.hosts;
    r->rule_count = (uint32_t)total;
    r->service_offset = so;
    r->endpoint_offset = eo;
    r->didx_offset = io;
    r->didx_size = isz;
    return validate_catalog(r) && validate_clauses(r) && validate_rule_ids(r, clauses);
}

int fl_rules_open(struct fl_rules *r, const char *path, size_t max_bytes)
{
    struct fl_rules next = {0};
    if (!r || r->file.base || !didx_map_raw(&next.file, path, max_bytes)) return 0;
    const uint8_t *b = next.file.base;
    if (!memcmp(b, "DIDX", 4) && didx_open(&next.file.view, b, next.file.size, DIDX_TEST)) {
        /* Local bare domain indexes carry no service metadata or learning opt-in. */
        next.archive = b;
        next.version = le32(b + 4);
        next.domain_count = next.file.view.hosts;
        next.rule_count = le32(b + 24);
        next.didx_size = (uint32_t)next.file.size;
    } else if (!parse_flr(&next)) {
        didx_unmap(&next.file);
        return 0;
    }
    *r = next;
    return 1;
}

void fl_rules_close(struct fl_rules *r)
{
    if (!r) return;
    didx_unmap(&r->file);
    memset(r, 0, sizeof(*r));
}

/* FL_MORE is zero. Always set the status explicitly, including for misses
 * and invalid calls that reuse the output from a previous successful lookup. */
static int reset_result(struct fl_result *out, int status)
{
    if (out) {
        memset(out, 0, sizeof(*out));
        out->status = status;
    }
    return status;
}

/* Metadata lengths and zero padding have been validated by validate_catalog.
 * Learning requires both hostname evidence and explicit catalogue opt-in.
 * Bare DIDX indexes have no service metadata. */
static void attach_service(const struct fl_rules *r, struct fl_result *out, int learn)
{
    const uint8_t *p = find_service(r, out->service_id);
    if (!p) return;
    memcpy(out->service, p + 8, p[5]);
    memcpy(out->category, p + 72, p[6]);
    out->learnable = learn && p[4];
}

static int result_from_engine(const struct fl_rules *r, const struct flowloom_result *in,
                              struct fl_result *out)
{
    int status = in->status == FLOWLOOM_IDENTIFIED ? FL_HIT :
                 in->status == FLOWLOOM_CONFLICT ? FL_CONFLICT :
                 in->status == FLOWLOOM_PENDING ? FL_MORE : FL_UNKNOWN;
    reset_result(out, status);
    memcpy(out->host, in->host, sizeof(out->host));
    strcpy(out->reason, flowloom_reason_string(in->reason));
    if (in->host[0]) {
        if (in->protocol == FLOWLOOM_PROTO_TLS) strcpy(out->evidence, "tls_sni");
        else if (in->protocol == FLOWLOOM_PROTO_HTTP) strcpy(out->evidence, "http_host");
    }
    if (status == FL_HIT) {
        out->service_id = in->app_id;
        out->rule_id = in->rule_id;
        attach_service(r, out, in->learnable);
    }
    return status;
}

int fl_buffer(const struct fl_rules *r, struct fl_handshake *h, uint32_t offset,
              const void *data, size_t len, uint16_t port, int evidence)
{
    if (!h || !r || (!r->archive && !r->file.view.entry) || !port ||
        (!data && len) || (evidence != FL_TLS && evidence != FL_HTTP))
        return -1;
    uint8_t protocol = evidence == FL_TLS ? FLOWLOOM_PROTO_TLS : FLOWLOOM_PROTO_HTTP;
    if (!h->initialized) {
        /* Start a fresh generation even if only the initialized flag was
         * reset. Bytes can only be read after their coverage bit is set.
         * The slot owner still wipes the whole payload at release. */
        memset(h->core.present, 0, sizeof(h->core.present));
        h->core.max_end = 0;
        h->core.finished = h->core.conflict = h->core.saw_fin = 0;
        h->core.rules = &r->file.view;
        h->core.protocol_hint = protocol;
        h->core.port = port;
        h->initialized = 1;
    } else if (h->core.rules != &r->file.view || h->core.protocol_hint != protocol ||
               h->core.port != port) {
        return -1;
    }
    int rc = flowloom_engine_feed(&h->core, offset, data, len, 0);
    if (rc == FLOWLOOM_PENDING) return FL_MORE;
    if (rc == FLOWLOOM_CONFLICT) return FL_CONFLICT;
    if (rc == FLOWLOOM_UNKNOWN) return FL_UNKNOWN;
    return -1;
}

int fl_feed(const struct fl_rules *r, struct fl_handshake *h, uint32_t offset,
            const void *data, size_t len, uint16_t port, int evidence, struct fl_result *out)
{
    if (!out || fl_buffer(r, h, offset, data, len, port, evidence) < 0)
        return reset_result(out, -1);
    struct flowloom_result result;
    flowloom_engine_result(&h->core, &result);
    return result_from_engine(r, &result, out);
}

int fl_finish(const struct fl_rules *r, struct fl_handshake *h, struct fl_result *out)
{
    if (!out || !h || !h->initialized || !r || (!r->archive && !r->file.view.entry) ||
        h->core.rules != &r->file.view)
        return reset_result(out, -1);
    struct flowloom_result result;
    flowloom_engine_finish(&h->core, &result);
    return result_from_engine(r, &result, out);
}

void fl_clear(struct fl_handshake *h)
{
    if (h) memset(h, 0, sizeof(*h));
}

int fl_host(const struct fl_rules *r, const char *host, size_t len, uint16_t port,
            int evidence, struct fl_result *out)
{
    if (!out || !r || (!r->archive && !r->file.view.entry) || !host || !port ||
        len > FLOWLOOM_MAX_HOST || (evidence != FL_TLS && evidence != FL_HTTP))
        return reset_result(out, -1);

    reset_result(out, FL_UNKNOWN);
    struct didx_result match;
    int rc = didx_resolve(&r->file.view, host, len,
                          evidence == FL_TLS ? DIDX_TLS_TCP : DIDX_HTTP_TCP,
                          port, &match, out->host);
    if (rc == DIDX_INVALID) {
        memset(out->host, 0, sizeof(out->host));
        strcpy(out->reason, "malformed");
        return out->status;
    }
    strcpy(out->evidence, evidence == FL_TLS ? "tls_sni" : "http_host");
    if (rc == DIDX_HIT) {
        out->status = FL_HIT;
        out->service_id = match.app_id;
        out->rule_id = match.rule_id;
        attach_service(r, out, 1);
        strcpy(out->reason, "none");
    } else if (rc == DIDX_CONFLICT) {
        out->status = FL_CONFLICT;
        strcpy(out->reason, "rule_conflict");
    } else {
        strcpy(out->reason, "no_rule");
    }
    return out->status;
}

/* FLR endpoint records are sorted by the 20-byte network-order key.
 * Compare its first four bytes numerically before reading the address.
 * A validated IPv4 record has twelve trailing zeros, so the caller only
 * needs to provide the four address bytes. */
static uint32_t be32(const uint8_t *p)
{
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8) | p[3];
}

int fl_endpoint(const struct fl_rules *r, int family, const uint8_t *address,
                int protocol, uint16_t port, struct fl_result *out)
{
    if (!out || !r || !r->archive || !address || (family != 4 && family != 6) ||
        (protocol != 6 && protocol != 17) || !port) return reset_result(out, -1);

    reset_result(out, FL_UNKNOWN);
    uint32_t key = ((uint32_t)family << 24) | ((uint32_t)protocol << 16) | port;
    uint32_t lo = 0, hi = r->endpoint_count;
    while (lo < hi) {
        uint32_t mid = lo + (hi - lo) / 2;
        const uint8_t *p = endpoint_record(r, mid);
        uint32_t prefix = be32(p);
        int cmp = prefix == key ? memcmp(p + 4, address, family == 4 ? 4u : 16u) :
                  prefix < key ? -1 : 1;
        if (cmp < 0) lo = mid + 1;
        else if (cmp > 0) hi = mid;
        else {
            out->status = FL_HIT;
            out->service_id = le32(p + 20);
            out->rule_id = le32(p + 24);
            attach_service(r, out, 0);
            strcpy(out->evidence, "endpoint");
            strcpy(out->reason, "none");
            return out->status;
        }
    }
    strcpy(out->reason, "no_endpoint_rule");
    return out->status;
}
