/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_FL_H
#define FLOWLOOM_FL_H
#include "flowloom_engine.h"
#include "didx_file.h"
#ifdef __cplusplus
extern "C" {
#endif

enum { FL_MORE=0, FL_HIT=1, FL_UNKNOWN=2, FL_CONFLICT=3 };
enum { FL_TLS=1, FL_HTTP=2 };
struct fl_result {
    uint32_t service_id, rule_id;
    int status, learnable;
    char service[64], category[32], host[FLOWLOOM_MAX_HOST + 1u];
    char evidence[16], reason[32];
};
struct fl_rules {
    struct didx_file file;
    const uint8_t *archive;
    uint32_t version, count, domain_count, endpoint_count, rule_count;
    uint32_t service_offset, endpoint_offset, didx_offset, didx_size;
};
struct fl_handshake {
    struct flowloom_engine core;
    uint8_t initialized;
};
struct fl_service {
    uint32_t service_id;
    int learnable;
    char service[64], category[32];
};
/* Start with a zeroed object. Publish only a successful candidate, then close
 * its predecessor once readers have drained. Never truncate a mapped file. */
int fl_rules_open(struct fl_rules *rules, const char *path, size_t max_bytes);
void fl_rules_close(struct fl_rules *rules);
/* Buffer a bounded fragment without evaluating the prefix. FL_MORE means
 * accepted, FL_CONFLICT or FL_UNKNOWN means discard this generation, and
 * -1 means invalid input. Call fl_finish once after all ordinals arrive. */
int fl_buffer(const struct fl_rules *rules, struct fl_handshake *handshake,
              uint32_t stream_offset, const void *data, size_t len,
              uint16_t destination_port, int evidence);
/* Use one zeroed handshake per connection generation. Only submit the first
 * client request and stop on any result other than FL_MORE. */
int fl_feed(const struct fl_rules *rules, struct fl_handshake *handshake,
            uint32_t stream_offset, const void *data, size_t len,
            uint16_t destination_port, int evidence, struct fl_result *out);
int fl_finish(const struct fl_rules *rules, struct fl_handshake *handshake,
              struct fl_result *out);
void fl_clear(struct fl_handshake *handshake);
int fl_host(const struct fl_rules *rules, const char *host, size_t len,
            uint16_t destination_port, int evidence, struct fl_result *out);
int fl_endpoint(const struct fl_rules *rules, int family, const uint8_t *address,
                int protocol, uint16_t destination_port, struct fl_result *out);
int fl_service_at(const struct fl_rules *rules, uint32_t index, struct fl_service *out);
int fl_service_by_id(const struct fl_rules *rules, uint32_t service_id, struct fl_service *out);
#ifdef __cplusplus
}
#endif
#endif
