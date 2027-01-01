/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_INTERFACES_H
#define FLOWLOOM_INTERFACES_H
#include "abi.h"
#include <string.h>

struct fl_interfaces {
    unsigned count;
    char names[FL_INTERFACES][16];
};

static inline int fl_interfaces_parse(struct fl_interfaces *list, const char *value)
{
    list->count = 0;
    for (;;) {
        size_t n = strspn(value, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.-");
        if (list->count == FL_INTERFACES || !n || n >= sizeof(list->names[0]) ||
            value[0] == '-' || (value[n] && value[n] != ',')) return 0;
        char *name = list->names[list->count];
        memcpy(name, value, n);
        name[n] = 0;
        if (!strcmp(name, ".") || !strcmp(name, "..") || !strcmp(name, "auto")) return 0;
        for (unsigned i = 0; i < list->count; ++i)
            if (!strcmp(name, list->names[i])) return 0;
        ++list->count;
        if (!value[n]) return 1;
        value += n + 1;
    }
}
#endif
