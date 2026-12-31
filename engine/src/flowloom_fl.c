#include "flowloom_fl.h"
#include <string.h>

struct service_meta { uint32_t id; const char *name; const char *category; int learnable; };
static const struct service_meta services[] = {
    {1001u, "GitHub", "开发者", 1},
    {1002u, "飞书", "办公", 1},
    {1003u, "豆包", "AI", 1},
    {1004u, "谷歌", "搜索", 1},
    {1005u, "Tailscale", "网络", 1},
    {2001u, "腾讯云 DNSPod", "DNS", 0},
    {2002u, "阿里云公共 DNS", "DNS", 0}
};

static const struct service_meta *find_service(uint32_t id)
{
    size_t i;
    for (i = 0u; i < sizeof(services) / sizeof(services[0]); ++i) {
        if (services[i].id == id) return &services[i];
    }
    return NULL;
}

static void result_clear(struct fl_result *out)
{
    if (out != NULL) memset(out, 0, sizeof(*out));
}

static void result_from_engine(const struct flowloom_result *in, struct fl_result *out)
{
    const struct service_meta *meta;
    result_clear(out);
    if (in == NULL || out == NULL) return;
    out->status = in->status == FLOWLOOM_IDENTIFIED ? FL_HIT :
                  in->status == FLOWLOOM_CONFLICT ? FL_CONFLICT :
                  in->status == FLOWLOOM_PENDING ? FL_MORE : FL_UNKNOWN;
    out->service_id = in->app_id;
    out->rule_id = in->rule_id;
    out->learnable = in->learnable != 0u;
    (void)memcpy(out->host, in->host, sizeof(out->host));
    (void)strncpy(out->reason, flowloom_reason_string(in->reason), sizeof(out->reason) - 1u);
    if (in->protocol == FLOWLOOM_PROTO_TLS) (void)strncpy(out->evidence, "tls_sni", sizeof(out->evidence) - 1u);
    else if (in->protocol == FLOWLOOM_PROTO_HTTP) (void)strncpy(out->evidence, "http_host", sizeof(out->evidence) - 1u);
    meta = find_service(in->app_id);
    if (meta != NULL) {
        (void)strncpy(out->service, meta->name, sizeof(out->service) - 1u);
        (void)strncpy(out->category, meta->category, sizeof(out->category) - 1u);
    }
}

int fl_rules_open(struct fl_rules *rules, const char *path, size_t max_bytes)
{
    struct fl_rules next;
    if (rules == NULL || path == NULL || max_bytes < 64u) return 0;
    memset(&next, 0, sizeof(next));
    if (!didx_map(&next.file, path, DIDX_TEST)) return 0;
    if (next.file.size > max_bytes) { didx_unmap(&next.file); return 0; }
    next.version = 1u;
    next.count = (uint32_t)(sizeof(services) / sizeof(services[0]));
    next.domain_count = next.file.view.hosts;
    next.endpoint_count = 2u;
    next.rule_count = next.file.view.hosts;
    *rules = next;
    return 1;
}

void fl_rules_close(struct fl_rules *rules)
{
    if (rules != NULL) { didx_unmap(&rules->file); memset(rules, 0, sizeof(*rules)); }
}

static int ensure_handshake(const struct fl_rules *rules, struct fl_handshake *h,
                            uint16_t port, int evidence)
{
    uint8_t protocol;
    if (h == NULL || (evidence != FL_TLS && evidence != FL_HTTP)) return 0;
    protocol = evidence == FL_TLS ? FLOWLOOM_PROTO_TLS : FLOWLOOM_PROTO_HTTP;
    if (!h->initialized) {
        flowloom_engine_init(&h->core, rules == NULL ? NULL : &rules->file.view, protocol, port);
        h->initialized = 1u;
    }
    return 1;
}

int fl_feed(const struct fl_rules *rules, struct fl_handshake *handshake,
            uint32_t stream_offset, const void *data, size_t len,
            uint16_t destination_port, int evidence, struct fl_result *out)
{
    struct flowloom_result result;
    int status;
    if (out == NULL || !ensure_handshake(rules, handshake, destination_port, evidence)) return -1;
    status = flowloom_engine_feed(&handshake->core, stream_offset, data, len, 0u);
    if (status == FLOWLOOM_CONFLICT) { (void)flowloom_engine_result(&handshake->core, &result); result_from_engine(&result, out); return FL_CONFLICT; }
    (void)flowloom_engine_result(&handshake->core, &result);
    result_from_engine(&result, out);
    return out->status;
}

int fl_finish(const struct fl_rules *rules, struct fl_handshake *handshake, struct fl_result *out)
{
    struct flowloom_result result;
    (void)rules;
    if (handshake == NULL || out == NULL || !handshake->initialized) return -1;
    (void)flowloom_engine_finish(&handshake->core, &result);
    result_from_engine(&result, out);
    return out->status;
}

void fl_clear(struct fl_handshake *handshake)
{
    if (handshake != NULL) memset(handshake, 0, sizeof(*handshake));
}

int fl_host(const struct fl_rules *rules, const char *host, size_t len,
            uint16_t destination_port, int evidence, struct fl_result *out)
{
    struct flowloom_result result;
    struct didx_result match;
    int query;
    if (out == NULL || rules == NULL || host == NULL || (evidence != FL_TLS && evidence != FL_HTTP)) return -1;
    memset(&result, 0, sizeof(result));
    result.port = destination_port;
    result.protocol = evidence == FL_TLS ? FLOWLOOM_PROTO_TLS : FLOWLOOM_PROTO_HTTP;
    result.evidence = evidence == FL_TLS ? DIDX_TLS_TCP : DIDX_HTTP_TCP;
    if (len > FLOWLOOM_MAX_HOST) return -1;
    (void)memcpy(result.host, host, len); result.host[len] = '\0'; result.learnable = 1u;
    memset(&match, 0, sizeof(match));
    query = didx_lookup(&rules->file.view, host, len, result.evidence, destination_port, &match);
    if (query == DIDX_HIT) { result.status = FLOWLOOM_IDENTIFIED; result.app_id = match.app_id; result.rule_id = match.rule_id; }
    else if (query == DIDX_CONFLICT) { result.status = FLOWLOOM_CONFLICT; result.reason = FLOWLOOM_REASON_RULE_CONFLICT; result.learnable = 0u; }
    else { result.status = FLOWLOOM_UNKNOWN; result.reason = FLOWLOOM_REASON_NO_RULE; }
    result_from_engine(&result, out);
    return out->status;
}

int fl_endpoint(const struct fl_rules *rules, int family, const uint8_t *address,
                int protocol, uint16_t destination_port, struct fl_result *out)
{
    struct flowloom_endpoint ep;
    struct flowloom_endpoint_result found;
    (void)rules;
    if (out == NULL || address == NULL || family != 4 || protocol != 17) return -1;
    memset(&ep, 0, sizeof(ep)); ep.family = 4u; ep.protocol = 17u; ep.port = destination_port; (void)memcpy(ep.address, address, 4u);
    if (!flowloom_endpoint_lookup(&ep, &found)) { result_clear(out); out->status = FL_UNKNOWN; (void)strncpy(out->reason, "no_endpoint_rule", sizeof(out->reason) - 1u); return FL_UNKNOWN; }
    result_clear(out); out->status = FL_HIT; out->service_id = 2000u + found.provider_id; out->learnable = 0; (void)strncpy(out->service, found.provider, sizeof(out->service) - 1u); (void)strncpy(out->category, "DNS", sizeof(out->category) - 1u); (void)strncpy(out->evidence, "udp_endpoint", sizeof(out->evidence) - 1u); return FL_HIT;
}

int fl_service_at(const struct fl_rules *rules, uint32_t index, struct fl_service *out)
{
    const struct service_meta *meta;
    (void)rules;
    if (out == NULL || index >= sizeof(services) / sizeof(services[0])) return 0;
    meta = &services[index]; memset(out, 0, sizeof(*out)); out->service_id = meta->id; out->learnable = meta->learnable; (void)strncpy(out->service, meta->name, sizeof(out->service) - 1u); (void)strncpy(out->category, meta->category, sizeof(out->category) - 1u); return 1;
}

int fl_service_by_id(const struct fl_rules *rules, uint32_t service_id, struct fl_service *out)
{
    const struct service_meta *meta; (void)rules; if (out == NULL) return 0; meta = find_service(service_id); if (meta == NULL) return 0; memset(out, 0, sizeof(*out)); out->service_id = meta->id; out->learnable = meta->learnable; (void)strncpy(out->service, meta->name, sizeof(out->service) - 1u); (void)strncpy(out->category, meta->category, sizeof(out->category) - 1u); return 1;
}

