/* SPDX-License-Identifier: GPL-2.0-only */
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#define MAX_ROWS 256
#define MAX_TEXT 255
struct row {
    char client[64], dst[64], proto[8], host[MAX_TEXT + 1];
    char name[64], reason[32], evidence[32];
    unsigned port, id, flows;
    unsigned long long up, down, last;
};
static struct row rows[MAX_ROWS];
static size_t nrows;
static volatile sig_atomic_t stop_flag;
static void on_signal(int sig) { (void)sig; stop_flag = 1; }
static void copy_text(char *dst, size_t cap, const char *src) {
    if (!src) src = "";
    snprintf(dst, cap, "%s", src);
}
static void json_string(FILE *out, const char *s) {
    fputc('"', out);
    for (; *s; s++) {
        if (*s == '"' || *s == '\\') { fputc('\\', out); fputc(*s, out); }
        else if ((unsigned char)*s < 32) fputc(' ', out);
        else fputc(*s, out);
    }
    fputc('"', out);
}
static int find_row(const char *client, const char *dst, unsigned port, const char *proto) {
    for (size_t i = 0; i < nrows; i++)
        if (!strcmp(rows[i].client, client) && !strcmp(rows[i].dst, dst) &&
            rows[i].port == port && !strcmp(rows[i].proto, proto)) return (int)i;
    return -1;
}
static void ingest(char *line) {
    char *v[12] = {0};
    size_t nv = 0;
    for (char *p = strtok(line, " \t\r\n"); p && nv < 12; p = strtok(NULL, " \t\r\n")) v[nv++] = p;
    if (nv < 12) return;
    unsigned port = (unsigned)strtoul(v[2], NULL, 10);
    unsigned id = (unsigned)strtoul(v[6], NULL, 10);
    int idx = find_row(v[0], v[1], port, v[3]);
    if (idx < 0) {
        if (nrows == MAX_ROWS) { memmove(rows, rows + 1, sizeof(rows[0]) * (MAX_ROWS - 1)); nrows--; }
        idx = (int)nrows++;
        memset(&rows[idx], 0, sizeof rows[idx]);
        copy_text(rows[idx].client, sizeof rows[idx].client, v[0]);
        copy_text(rows[idx].dst, sizeof rows[idx].dst, v[1]);
        copy_text(rows[idx].proto, sizeof rows[idx].proto, v[3]);
        rows[idx].port = port;
    }
    copy_text(rows[idx].host, sizeof rows[idx].host, v[4]);
    copy_text(rows[idx].name, sizeof rows[idx].name, v[5]);
    rows[idx].id = id;
    copy_text(rows[idx].reason, sizeof rows[idx].reason, v[7]);
    copy_text(rows[idx].evidence, sizeof rows[idx].evidence, v[8]);
    rows[idx].flows += (unsigned)strtoul(v[9], NULL, 10);
    rows[idx].up += strtoull(v[10], NULL, 10);
    rows[idx].down += strtoull(v[11], NULL, 10);
    rows[idx].last = (unsigned long long)time(NULL);
}
static void write_records(const char *path) {
    char tmp[512];
    snprintf(tmp, sizeof tmp, "%s.tmp", path);
    FILE *f = fopen(tmp, "w");
    if (!f) return;
    fprintf(f, "{\"rows\":[");
    for (size_t i = 0; i < nrows; i++) {
        struct row *r = &rows[i];
        if (i) fputc(',', f);
        fprintf(f, "{\"client\":"); json_string(f, r->client);
        fprintf(f, ",\"dst\":"); json_string(f, r->dst);
        fprintf(f, ",\"port\":%u,\"proto\":", r->port); json_string(f, r->proto);
        fprintf(f, ",\"host\":"); json_string(f, r->host);
        fprintf(f, ",\"id\":%u,\"name\":", r->id); json_string(f, r->name);
        fprintf(f, ",\"reason\":"); json_string(f, r->reason);
        fprintf(f, ",\"evidence\":"); json_string(f, r->evidence);
        fprintf(f, ",\"flows\":%u,\"up_bytes\":\"%llu\",\"down_bytes\":\"%llu\",\"last\":%llu}", r->flows, r->up, r->down, r->last);
    }
    fprintf(f, "],\"evicted\":0}\n");
    fclose(f);
    rename(tmp, path);
}
int main(int argc, char **argv) {
    const char *input = argc > 1 ? argv[1] : "-";
    const char *out = argc > 2 ? argv[2] : "/var/run/flowloom/records.json";
    signal(SIGTERM, on_signal); signal(SIGINT, on_signal);
    FILE *f = !strcmp(input, "-") ? stdin : fopen(input, "r");
    if (!f) { perror(input); return 1; }
    char line[2048];
    while (!stop_flag && fgets(line, sizeof line, f)) { ingest(line); write_records(out); }
    write_records(out);
    if (f != stdin) fclose(f);
    return 0;
}

