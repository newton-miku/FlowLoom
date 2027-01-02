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
    assert(rules->version >= 5u && rules->count >= 131u);
    assert(rules->domain_count >= 300u && rules->endpoint_count >= 66u && rules->rule_count >= 705u);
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
    assert(fl_host(rules, "login.weixin.qq.com", strlen("login.weixin.qq.com"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1012u && out.rule_id == 101211u && !out.learnable);
    assert(fl_host(rules, "deep.login.weixin.qq.com", strlen("deep.login.weixin.qq.com"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1012u && out.rule_id == 101211u && !out.learnable);
    assert(fl_host(rules, "wechat.com", strlen("wechat.com"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1012u && out.rule_id == 101207u);
    assert(fl_host(rules, "MP.Weixin.QQ.COM.", strlen("MP.Weixin.QQ.COM."), 80u, FL_HTTP, &out) == FL_HIT);
    assert(out.service_id == 1012u && out.rule_id == 101204u);
    assert(fl_host(rules, "api.oopz.cn", strlen("api.oopz.cn"), 443u, FL_TLS, &out) == FL_HIT);
    assert(out.service_id == 1127u && !out.learnable);
    assert(fl_host(rules, "wechat.com.invalid", strlen("wechat.com.invalid"), 443u, FL_TLS, &out) == FL_UNKNOWN);
    assert(fl_host(rules, "weixin.qq.com.invalid", strlen("weixin.qq.com.invalid"), 443u, FL_TLS, &out) == FL_UNKNOWN);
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

static void test_dns_https_endpoints(const struct fl_rules *rules)
{
    static const struct {
        uint8_t family;
        uint8_t address[16];
        unsigned service;
    } cases[] = {
        {4, {223, 5, 5, 5}, 2002},
        {4, {223, 6, 6, 6}, 2002},
        {6, {0x24, 0, 0x32, 0, [15] = 1}, 2002},
        {6, {0x24, 0, 0x32, 0, 0xba, 0xba, [15] = 1}, 2002},
        {4, {8, 8, 8, 8}, 2003},
        {4, {8, 8, 4, 4}, 2003},
        {6, {0x20, 1, 0x48, 0x60, 0x48, 0x60, [14] = 0x88, 0x88}, 2003},
        {6, {0x20, 1, 0x48, 0x60, 0x48, 0x60, [14] = 0x88, 0x44}, 2003},
        {4, {223, 5, 5, 6}, 0},
        {6, {0x24, 0, 0x32, 0, [15] = 2}, 0},
        {4, {119, 29, 29, 29}, 0},
        {4, {1, 1, 1, 1}, 0},
    };
    if (rules->version < 14u) return;
    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); ++i) {
        struct fl_result out = {0};
        const uint8_t *ip = cases[i].address;
        uint8_t family = cases[i].family;
        int match = fl_endpoint(rules, family, ip, 6, 443, &out);
        if (rules->version >= 17u && cases[i].service) {
            assert(match == FL_HIT && out.service_id == cases[i].service);
            assert(out.rule_id == 210001u + i && !out.learnable);
            assert(!strcmp(out.evidence, "endpoint") && !out.host[0]);
        } else {
            assert(match == FL_UNKNOWN && !out.service_id);
        }
        assert(fl_endpoint(rules, family, ip, 17, 443, &out) == FL_UNKNOWN);
        assert(fl_endpoint(rules, family, ip, 6, 8443, &out) == FL_UNKNOWN);
    }
}

static void test_steam_downloads(const struct fl_rules *rules)
{
    struct fl_result out = {0};
    const char *host = "DL.Steam.Clngaa.COM.";
    const char *child = "cache1-syd1.steamcontent.com";
    unsigned sid = rules->version >= 19u ? 5001u : 1039u;
    int expected = rules->version >= 18u ? FL_HIT : FL_UNKNOWN;
    assert(fl_host(rules, host, strlen(host), 443, FL_TLS, &out) == expected);
    if (expected == FL_HIT) {
        assert(out.service_id == sid && out.rule_id == 220001u && out.learnable);
        assert(!strcmp(out.host, "dl.steam.clngaa.com"));
    }
    assert(fl_host(rules, host, strlen(host), 80, FL_HTTP, &out) == expected);
    if (expected == FL_HIT) assert(out.service_id == sid && out.rule_id == 220002u);
    assert(fl_host(rules, child, strlen(child), 443, FL_TLS, &out) == expected);
    if (expected == FL_HIT) assert(out.service_id == sid);
    assert(fl_host(rules, host, strlen(host), 443, FL_HTTP, &out) == FL_UNKNOWN);
    assert(fl_host(rules, child, strlen(child), 80, FL_TLS, &out) == FL_UNKNOWN);
    assert(fl_host(rules, child, strlen(child), 8443, FL_TLS, &out) == FL_UNKNOWN);
}

static void test_resolve_fast_path(const struct fl_rules *rules)
{
    static const struct {
        const char *input;
        const char *normalized;
        int evidence;
        uint16_t port;
        int status;
    } cases[] = {
        {"API.GITHUB.COM.", "api.github.com", DIDX_TLS_TCP, 443u, DIDX_HIT},
        {"deep.login.weixin.qq.com", "deep.login.weixin.qq.com",
         DIDX_TLS_TCP, 443u, DIDX_HIT},
        {"unlisted.example", "unlisted.example", DIDX_TLS_TCP, 443u, DIDX_MISS},
        {"wechat.com.invalid", "wechat.com.invalid", DIDX_TLS_TCP, 443u, DIDX_MISS},
    };
    for (size_t i = 0; i < sizeof(cases) / sizeof(cases[0]); ++i) {
        char normalized[254] = {0};
        struct didx_result fast = {0}, ordinary = {0};
        int a = didx_resolve(&rules->file.view, cases[i].input,
                             strlen(cases[i].input), cases[i].evidence,
                             cases[i].port, &fast, normalized);
        int b = didx_lookup(&rules->file.view, cases[i].input,
                            strlen(cases[i].input), cases[i].evidence,
                            cases[i].port, &ordinary);
        assert(a == cases[i].status && b == a);
        assert(strcmp(normalized, cases[i].normalized) == 0);
        assert(fast.app_id == ordinary.app_id && fast.rule_id == ordinary.rule_id);
    }
    {
        char normalized[254] = {'x'};
        struct didx_result out = {1u, 1u};
        assert(didx_resolve(&rules->file.view, "bad host", 8u,
                            DIDX_TLS_TCP, 443u, &out, normalized) == DIDX_INVALID);
        assert(normalized[0] == 0u && out.app_id == 0u && out.rule_id == 0u);
    }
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
    assert(fl_feed(rules, &h, 0u, bad, sizeof(bad), 443u, FL_TLS, &out) == FL_UNKNOWN);
    assert(fl_finish(rules, &h, &out) == FL_UNKNOWN);
    assert(!strcmp(out.reason, "malformed") && !out.host[0] && !out.evidence[0]);
    fl_clear(&h);
    assert(fl_feed(rules, &h, 0u, "abc", 3u, 443u, FL_TLS, &out) == FL_MORE);
    assert(fl_feed(rules, &h, 1u, "x", 1u, 443u, FL_TLS, &out) == FL_CONFLICT);
    assert(fl_finish(rules, &h, &out) == FL_CONFLICT);
}

static void test_terminal_results(const struct fl_rules *rules)
{
    const char request[] = "GET / HTTP/1.1\r\nHost: api.github.com\r\n\r\n";
    const char unknown[] = "GET / HTTP/1.1\r\nHost: unlisted.example\r\n\r\n";
    struct fl_handshake h = {0};
    struct fl_result out;
    assert(fl_feed(rules, &h, 0u, request, sizeof(request) - 1u, 80u, FL_HTTP, &out) == FL_HIT);
    assert(out.service_id == 1001u && !strcmp(out.evidence, "http_host"));
    assert(fl_feed(rules, &h, FLOWLOOM_MAX_HANDSHAKE - 1u, "xx", 2u, 80u, FL_HTTP, &out)
           == FL_UNKNOWN);
    assert(!strcmp(out.reason, "budget") && !out.service_id && !out.learnable);
    for (unsigned i = 0; i < 2u; ++i) {
        assert(fl_finish(rules, &h, &out) == FL_UNKNOWN);
        assert(!strcmp(out.reason, "budget") && !out.host[0] && !out.evidence[0]);
        assert(!out.service_id && !out.rule_id && !out.learnable && !out.service[0]);
    }
    fl_clear(&h);
    assert(fl_feed(rules, &h, 0u, request, sizeof(request) - 1u, 80u, FL_HTTP, &out) == FL_HIT);
    assert(fl_feed(rules, &h, 0u, "X", 1u, 80u, FL_HTTP, &out) == FL_CONFLICT);
    assert(fl_finish(rules, &h, &out) == FL_CONFLICT);
    assert(!strcmp(out.reason, "overlap_conflict") && !out.host[0] && !out.evidence[0]);
    assert(!out.service_id && !out.learnable);
    fl_clear(&h);
    assert(fl_feed(rules, &h, 1u, request + 1u, sizeof(request) - 2u, 80u, FL_HTTP, &out)
           == FL_MORE);
    assert(fl_finish(rules, &h, &out) == FL_UNKNOWN);
    assert(!strcmp(out.reason, "truncated") && !out.host[0] && !out.evidence[0]);
    fl_clear(&h);
    assert(fl_feed(rules, &h, 0u, unknown, sizeof(unknown) - 1u, 80u, FL_HTTP, &out)
           == FL_UNKNOWN);
    assert(!strcmp(out.host, "unlisted.example") && !strcmp(out.evidence, "http_host"));
    assert(!strcmp(out.reason, "no_rule") && !out.service_id && !out.learnable);
}

static void test_deferred(const struct fl_rules *rules)
{
    const char request[] = "GET / HTTP/1.1\r\nHost: api.github.com\r\n\r\n";
    struct fl_handshake h = {0};
    struct fl_result out;
    size_t len = sizeof(request) - 1u;
    assert(fl_buffer(rules, &h, 1, request + 1, len - 1, 80, FL_HTTP) == FL_MORE);
    assert(fl_buffer(rules, &h, 0, request, 1, 443, FL_TLS) < 0);
    assert(fl_buffer(rules, &h, 0, request, 1, 80, FL_HTTP) == FL_MORE);
    assert(fl_buffer(rules, &h, 0, request, len, 80, FL_HTTP) == FL_MORE);
    assert(fl_finish(rules, &h, &out) == FL_HIT && out.service_id == 1001u);
    assert(fl_buffer(rules, &h, 0, request, len, 80, FL_HTTP) < 0);
    fl_clear(&h);
    assert(fl_buffer(rules, &h, 0, request, len, 80, FL_HTTP) == FL_MORE);
    assert(fl_buffer(rules, &h, 0, "X", 1, 80, FL_HTTP) == FL_CONFLICT);
    assert(fl_finish(rules, &h, &out) == FL_CONFLICT);
    assert(!out.host[0] && !out.service_id && !out.learnable);
    fl_clear(&h);
    assert(fl_buffer(rules, &h, FLOWLOOM_MAX_HANDSHAKE, "x", 1, 80, FL_HTTP) == FL_UNKNOWN);
    assert(fl_finish(rules, &h, &out) == FL_UNKNOWN && !strcmp(out.reason, "budget"));
}

int main(int argc, char **argv)
{
    struct fl_rules rules = {0};
    if (argc != 2) { fprintf(stderr, "usage: %s /services.flr\n", argv[0]); return 2; }
    assert(fl_rules_open(&rules, argv[1], 1u << 20));
    test_rules(&rules);
    test_dns_https_endpoints(&rules);
    test_steam_downloads(&rules);
    test_resolve_fast_path(&rules);
    test_fragmented(&rules);
    test_bad_inputs(&rules);
    test_terminal_results(&rules);
    test_deferred(&rules);
    fl_rules_close(&rules);
    puts("fl tests passed with services.flr");
    return 0;
}
