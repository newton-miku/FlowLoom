#ifndef FLOWLOOM_POLICY_H
#define FLOWLOOM_POLICY_H
#include <stddef.h>
#include <stdio.h>
#define FL_MAX 128
#define FL_STR 96
#define FL_CFG_MAX 65536
#define FL_SHIFT_DEFAULT 24
#define FL_MARK_MASK_DEFAULT 0x0F000000u
typedef struct { int id; char name[FL_STR], ifname[FL_STR], gateway[FL_STR], local[FL_STR], source[FL_STR]; int family, metric, weight, table; } FlWan;
typedef struct { char name[FL_STR], mode[16], select[16], members[FL_STR]; } FlGroup;
typedef struct { int priority, family; char src[FL_STR], dst[FL_STR], proto[16], dport[32], group[FL_STR]; } FlRule;
typedef struct { unsigned long id; char group[FL_STR]; } FlService;
typedef struct { char lan_if[FL_STR], lan_cidr[FL_STR], default_group[FL_STR]; unsigned mark, mask, shift, table_base, rule_base; char bypass[FL_STR]; FlWan wans[FL_MAX]; size_t nwans; FlGroup groups[FL_MAX]; size_t ngroups; FlRule rules[FL_MAX]; size_t nrules; FlService services[FL_MAX]; size_t nservices; } FlConfig;
int fl_load(const char *path, FlConfig *c, char *err, size_t n);
int fl_validate(const FlConfig *c, char *err, size_t n);
int fl_emit_nft(const FlConfig *c, FILE *out);
int fl_emit_ip(const FlConfig *c, FILE *out);
int fl_apply(const FlConfig *c, int reload, char *err, size_t n);
int fl_stop(char *err, size_t n);
int fl_tick(const FlConfig *c, char *err, size_t n);
int fl_learn(const FlConfig *c, FILE *in, char *err, size_t n);
int fl_status(const FlConfig *c, FILE *out);
#endif
