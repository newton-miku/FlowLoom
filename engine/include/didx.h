/* SPDX-License-Identifier: GPL-2.0-only */
/* Reader for the v1 domain index.
 * Caller owns immutable bytes for the lifetime of the view, including readers
 * that are still using the old generation during a reload. */
#ifndef DIDX_H
#define DIDX_H
#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

enum { DIDX_TEST=3, DIDX_FLOWLOOM=4 };
enum { DIDX_TLS_TCP=1, DIDX_HTTP_TCP=2 };
enum { DIDX_INVALID=-1, DIDX_MISS=0, DIDX_HIT=1, DIDX_CONFLICT=2 };

struct didx {
    const uint8_t *entry, *slot, *clause, *pool;
    uint32_t space, hosts, mask, probes, children;
};

struct didx_result { uint32_t app_id, rule_id; };

/* A failed open leaves view untouched. Supply the expected namespace. */
int didx_open(struct didx *view, const void *image, size_t size, uint32_t space);
/* 254 bytes of output, including NUL. Returns length or zero on failure. */
size_t didx_normalize(char out[254], const char *host, size_t len);
/* CRC-32 of a complete image with its checksum field treated as zero. */
uint32_t didx_crc32(const uint8_t *image, size_t size);

/* Input is one bare DNS host (ASCII or already converted to A-labels).
 * Strip a validated HTTP authority port in the protocol parser, not here.
 * evidence must come from an observed TCP ClientHello or HTTP Host.
 * This API has no "guess by port" or "last host on device" path. */
int didx_lookup(const struct didx *view, const char *host, size_t len,
                uint32_t evidence, uint32_t port, struct didx_result *out);

/* Same query with the canonical host returned in a 254-byte buffer.
 * For an endpoint-only view (no entries), validate and return DIDX_MISS.
 * DIDX_INVALID leaves an empty string. */
int didx_resolve(const struct didx *view, const char *host, size_t len,
                 uint32_t evidence, uint32_t port, struct didx_result *out,
                 char normalized[254]);

#ifdef DIDX_COMPARE
int didx_compare(const struct didx *view, const char *host, size_t len,
                 uint32_t evidence, uint32_t port, struct didx_result *out,
                 unsigned method);
#endif
#ifdef __cplusplus
}
#endif
#endif
