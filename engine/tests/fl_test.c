#include "flowloom_fl.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
int main(void) {
    struct fl_rules r = {0};
    struct fl_result o = {0};
    struct fl_service s = {0};
    if (fl_rules_open(&r, "../build/rules/example-4c58fd61aa86b22e.didx", 1u << 20)) {
        assert(r.domain_count == 4u);
        assert(fl_host(&r, "api.github.com", 14u, 443u, FL_TLS, &o) == FL_HIT);
        assert(o.service_id == 1001u);
        assert(fl_service_by_id(&r, 1001u, &s) == 1);
        assert(s.service_id == 1001u);
        fl_rules_close(&r);
        puts("fl tests passed with rule image");
    } else {
        uint8_t dns[4] = {119u, 29u, 29u, 29u};
        assert(fl_endpoint(NULL, 4, dns, 17, 53, &o) == FL_HIT);
        assert(o.service_id == 2001u);
        puts("fl tests passed without optional rule image");
    }
    return 0;
}
