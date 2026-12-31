#include "flowloom_fl.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static void test_rules(const struct fl_rules *rules)
{
    struct fl_result out = {0};
    struct fl_service service = {0};
    uint8_t v4[4] = {119u, 29u, 29u, 29u};
    uint8_t v6[16] = {0x24u, 0x02u, 0x4eu, 0x00u};
    uint8_t miss4[4] = {9u, 9u, 9u, 9u};
    assert(rules->version == 1u && rules->count >= 50u);
    assert(rules->domain_count >= 60u && rules->endpoint_count == 30u);
    assert(fl_host(rules, "api.github.com", strlen("api.github.com"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1001u && strcmp(out.service, "GitHub") == 0);
    assert(fl_host(rules, "api.openai.com", strlen("api.openai.com"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1034u);
    assert(fl_host(rules, "dnf.game.qq.com", strlen("dnf.game.qq.com"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1101u);
    assert(fl_host(rules, "foo.github.io", strlen("foo.github.io"), 443u, FL_TLS, &out) == FL_UNKNOWN);
    assert(fl_host(rules, "subdomain.github.com", strlen("subdomain.github.com"), 443u, FL_TLS, &out) == FL_UNKNOWN);
    assert(fl_host(rules, "chatgpt.com", strlen("chatgpt.com"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1052u);
    assert(fl_host(rules, "mihoyo.com", strlen("mihoyo.com"), 443u, FL_TLS, &out) == FL_UNKNOWN);
    assert(fl_host(rules, "cdn.azureedge.net", strlen("cdn.azureedge.net"), 443u, FL_TLS, &out) == FL_UNKNOWN);
    assert(fl_host(rules, "dns.google", strlen("dns.google"), 853u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 2003u);
    assert(fl_host(rules, "api.perplexity.ai", strlen("api.perplexity.ai"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1121u);
    assert(fl_host(rules, "web.whatsapp.com", strlen("web.whatsapp.com"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1123u);
    assert(fl_host(rules, "api.github.com", strlen("api.github.com"), 80u, FL_TLS, &out) == FL_UNKNOWN);
    assert(fl_endpoint(rules, 4, v4, 17, 53u, &out) == FL_HIT && out.service_id == 2001u);
    assert(fl_endpoint(rules, 6, v6, 17, 53u, &out) == FL_HIT && out.service_id == 2001u);
    assert(strcmp(out.evidence, "endpoint") == 0 && out.learnable == 0);
    assert(fl_endpoint(rules, 4, miss4, 17, 53u, &out) == FL_UNKNOWN);
    assert(out.status == FL_UNKNOWN && strcmp(out.reason, "no_endpoint_rule") == 0);
    assert(fl_endpoint(rules, 4, v4, 1, 53u, &out) == -1 && out.status == -1);
    assert(fl_endpoint(rules, 4, v4, 17, 0u, &out) == -1 && out.status == -1);
    assert(fl_service_by_id(rules, 1040u, &service) == 1 && strcmp(service.service, "Epic Games") == 0);
    assert(fl_service_at(rules, 0u, &service) == 1 && service.service_id == 1001u);
}

static void test_fragmented(const struct fl_rules *rules)
{
    const char request[] = "GET / HTTP/1.1\r\nHost: api.github.com:443\r\n\r\n";
    struct fl_handshake h = {0};
    struct fl_result out = {0};
    size_t n = strlen(request);
    assert(fl_feed(rules, &h, 18u, request + 18u, n - 18u, 80u, FL_HTTP, &out) == FL_MORE);
    assert(fl_feed(rules, &h, 0u, request, 18u, 80u, FL_HTTP, &out) == FL_HIT);
    assert(out.service_id == 1001u && strcmp(out.host, "api.github.com") == 0);
    assert(fl_finish(rules, &h, &out) == FL_HIT);
    fl_clear(&h);
}

static void test_bad_inputs(const struct fl_rules *rules)
{
    uint8_t bad[8] = {22u, 3u, 3u, 0xffu, 0xffu, 1u, 0u, 0u};
    struct fl_handshake h = {0};
    struct fl_result out = {0};
    assert(fl_feed(rules, &h, 0u, bad, sizeof(bad), 443u, FL_TLS, &out) == FL_MORE);
    assert(fl_finish(rules, &h, &out) == FL_MORE || out.status == FL_UNKNOWN);
    fl_clear(&h);
    assert(fl_feed(rules, &h, 0u, "abc", 3u, 443u, FL_TLS, &out) == FL_MORE);
    assert(fl_feed(rules, &h, 1u, "x", 1u, 443u, FL_TLS, &out) == FL_CONFLICT);
    assert(fl_finish(rules, &h, &out) == FL_CONFLICT);
}

int main(int argc, char **argv)
{
    struct fl_rules rules = {0};
    if (argc != 2) { fprintf(stderr, "usage: %s /services.flr\n", argv[0]); return 2; }
    assert(fl_rules_open(&rules, argv[1], 1u << 20));
    test_rules(&rules);
    test_fragmented(&rules);
    test_bad_inputs(&rules);
    fl_rules_close(&rules);
    puts("fl tests passed with services.flr");
    return 0;
}
