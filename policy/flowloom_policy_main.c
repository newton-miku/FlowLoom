/* SPDX-License-Identifier: GPL-2.0-only */
#include "flowloom_policy.h"
#include <string.h>

static int usage(void)
{
    fprintf(stderr, "usage: flowloom-policy check|plan|nft|ip|apply|reload|tick|learn|status CONFIG\n"
                    "       flowloom-policy stop [CONFIG]\n");
    return 2;
}

int main(int argc, char **argv)
{
    static FlConfig c;
    char err[256] = {0};
    int result;
    if (argc < 2) return usage();
    const char *cmd = argv[1];
    if (!strcmp(cmd, "stop") && (argc == 2 || argc == 3)) {
        if (argc == 3) {
            if (fl_load(argv[2], &c, err, sizeof(err))) goto fail;
            result = fl_stop_config(&c, err, sizeof(err));
        } else result = fl_stop(err, sizeof(err));
    } else {
        if (argc != 3) return usage();
        if (fl_load(argv[2], &c, err, sizeof(err))) goto fail;
        if (!strcmp(cmd, "check")) {
            puts("ok");
            return 0;
        }
        if (!strcmp(cmd, "plan")) {
            printf("lan %s %s %s\nwans %zu groups %zu rules %zu services %zu\n"
                   "default %s mask 0x%08X\n", c.lan_if, c.lan[0], c.lan[1],
                   c.nwans, c.ngroups, c.nrules, c.nservices, c.default_group, c.mask);
            for (size_t i = 0; i < c.nwans; ++i) {
                const FlWan *w = &c.wans[i];
                printf("wan %d dev=%s gw=%s local=%s source=%s table=%d metric=%d weight=%d probes=%d\n",
                       w->id, w->ifname, w->gateway, w->local, w->source, w->table,
                       w->metric, w->weight, w->nprobes);
            }
            return 0;
        }
        if (!strcmp(cmd, "nft")) result = fl_emit_nft(&c, stdout);
        else if (!strcmp(cmd, "ip")) result = fl_emit_ip(&c, stdout);
        else if (!strcmp(cmd, "status")) result = fl_status(&c, stdout);
        else if (!strcmp(cmd, "tick")) result = fl_tick(&c, err, sizeof(err));
        else if (!strcmp(cmd, "learn")) result = fl_learn(&c, stdin, err, sizeof(err));
        else if (!strcmp(cmd, "apply") || !strcmp(cmd, "reload"))
            result = fl_apply(&c, !strcmp(cmd, "reload"), err, sizeof(err));
        else return usage();
    }
    if (!result) return 0;
fail:
    fprintf(stderr, "flowloom-policy: %s\n", *err ? err : "operation failed");
    return 1;
}
