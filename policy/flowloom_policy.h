/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_POLICY_H
#define FLOWLOOM_POLICY_H

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#define FL_MAX_WANS 14
#define FL_MAX_GROUPS 32
#define FL_MAX_RULES 128
#define FL_MAX_SERVICES 256
#define FL_MAX_LEASES 1024
#define FL_MAX_BYPASS 32
#define FL_MAX_PROBES 4
#define FL_STR 64
#define FL_CFG_MAX 65536
#define FL_SHIFT_DEFAULT 24

typedef struct {
    int id, family, metric, weight, table, nprobes;
    char name[32], ifname[16], gateway[FL_STR], local[FL_STR], source[FL_STR];
    char probe[FL_MAX_PROBES][FL_STR];
} FlWan;

typedef struct { int id, metric, weight; } FlMember;

typedef struct {
    char name[32], mode[16], select[16];
    int count;
    FlMember members[FL_MAX_WANS];
} FlGroup;

typedef struct {
    int family, fallback, dport;
    char src[FL_STR], dst[FL_STR], proto[8], group[32];
} FlRule;

typedef struct { unsigned long id; char group[32]; } FlService;

typedef struct {
    char lan_if[16], lan[2][FL_STR], default_group[32];
    unsigned mask, shift, table_base, rule_base;
    char bypass[FL_MAX_BYPASS][FL_STR];
    FlWan wans[FL_MAX_WANS];
    FlGroup groups[FL_MAX_GROUPS];
    FlRule rules[FL_MAX_RULES];
    FlService services[FL_MAX_SERVICES];
    size_t nwans, ngroups, nrules, nservices, nbypass;
} FlConfig;

int fl_load(const char *path, FlConfig *c, char *err, size_t n);
int fl_validate(const FlConfig *c, char *err, size_t n);
int fl_emit_nft(const FlConfig *c, FILE *out);
int fl_emit_ip(const FlConfig *c, FILE *out);
int fl_apply(const FlConfig *c, int reload, char *err, size_t n);
int fl_stop(char *err, size_t n);
int fl_stop_config(const FlConfig *c, char *err, size_t n);
int fl_tick(const FlConfig *c, char *err, size_t n);
int fl_learn(const FlConfig *c, FILE *in, char *err, size_t n);
int fl_status(const FlConfig *c, FILE *out);
#endif
