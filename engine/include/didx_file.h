/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef DIDX_FILE_H
#define DIDX_FILE_H
#include "didx.h"
#ifdef __cplusplus
extern "C" {
#endif
struct didx_file { struct didx view; const void *base; size_t size; };
int didx_map_raw(struct didx_file *dst, const char *path, size_t max_size);
int didx_map(struct didx_file *dst, const char *path, uint32_t space);
void didx_unmap(struct didx_file *file);
#ifdef __cplusplus
}
#endif
#endif
