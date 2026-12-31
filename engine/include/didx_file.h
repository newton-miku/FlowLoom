/* Optional read-only file mapping. The core reader only needs didx.h. */
#ifndef DIDX_FILE_H
#define DIDX_FILE_H
#include "didx.h"

#ifdef __cplusplus
extern "C" {
#endif

struct didx_file {
    struct didx view;
    const void *base;
    size_t size;
};

/* Use a fresh, zero-initialized object. Paths are UTF-8 on Windows.
 * On failure nothing is installed. Never edit a mapped file in place.
 * Publish new generations as new files. One owner closes the old mapping
 * only after all queries using its view have returned. */
int didx_map(struct didx_file *dst, const char *path, uint32_t space);
void didx_unmap(struct didx_file *file);

#ifdef __cplusplus
}
#endif
#endif
