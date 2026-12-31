#ifndef FLOWLOOM_ENGINE_H
#define FLOWLOOM_ENGINE_H
#include <stdint.h>
#include <stddef.h>
#include "didx.h"
#ifdef __cplusplus
extern "C" {
#endif

#define FLOWLOOM_ENGINE_ABI 1u
#define FLOWLOOM_MAX_HANDSHAKE 4096u
#define FLOWLOOM_MAX_HOST 254u

enum flowloom_protocol { FLOWLOOM_PROTO_NONE=0, FLOWLOOM_PROTO_TLS=1, FLOWLOOM_PROTO_HTTP=2 };
enum flowloom_status { FLOWLOOM_PENDING=0, FLOWLOOM_IDENTIFIED=1, FLOWLOOM_UNKNOWN=2, FLOWLOOM_CONFLICT=3, FLOWLOOM_INVALID=-1 };
enum flowloom_reason {
    FLOWLOOM_REASON_NONE=0, FLOWLOOM_REASON_NO_EVIDENCE=1, FLOWLOOM_REASON_BUDGET=2,
    FLOWLOOM_REASON_TRUNCATED=3, FLOWLOOM_REASON_MALFORMED=4, FLOWLOOM_REASON_ECH=5,
    FLOWLOOM_REASON_NO_RULE=6, FLOWLOOM_REASON_RULE_CONFLICT=7, FLOWLOOM_REASON_OVERLAP=8,
    FLOWLOOM_REASON_UNSUPPORTED=9
};

struct flowloom_result {
    int status;
    uint32_t app_id;
    uint32_t rule_id;
    uint32_t evidence;
    uint16_t port;
    uint8_t protocol;
    uint8_t learnable;
    uint16_t reason;
    char host[FLOWLOOM_MAX_HOST+1];
};

struct flowloom_engine {
    uint8_t bytes[FLOWLOOM_MAX_HANDSHAKE];
    uint8_t present[FLOWLOOM_MAX_HANDSHAKE/8];
    uint16_t max_end;
    uint16_t port;
    uint8_t protocol_hint;
    uint8_t finished;
    uint8_t conflict;
    uint8_t saw_fin;
    const struct didx *rules;
};

void flowloom_engine_init(struct flowloom_engine *e, const struct didx *rules,
                          uint8_t protocol_hint, uint16_t destination_port);
int flowloom_engine_feed(struct flowloom_engine *e, uint32_t offset,
                         const void *data, size_t len, uint8_t direction);
int flowloom_engine_finish(struct flowloom_engine *e, struct flowloom_result *out);
int flowloom_engine_result(const struct flowloom_engine *e, struct flowloom_result *out);

struct flowloom_endpoint {
    uint8_t family;
    uint8_t address[16];
    uint8_t protocol;
    uint16_t port;
};
struct flowloom_endpoint_result {
    uint8_t found;
    uint8_t provider_id;
    const char *provider;
};
int flowloom_endpoint_lookup(const struct flowloom_endpoint *ep,
                             struct flowloom_endpoint_result *out);
const char *flowloom_reason_string(uint16_t reason);
#ifdef __cplusplus
}
#endif
#endif
