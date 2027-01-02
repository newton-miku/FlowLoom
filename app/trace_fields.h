/* SPDX-License-Identifier: GPL-2.0-only */
/* Bounded display parser shared by HTTP and recognized plaintext datagrams.
 * Never emit an arbitrary value, even for an apparently innocuous key. */
#ifndef FLOWLOOM_TRACE_FIELDS_H
#define FLOWLOOM_TRACE_FIELDS_H
#include <string.h>
#include <stdio.h>

#define TRACE_FIELD_BYTES 512u
#define TRACE_FIELD_COUNT 16u
#define TRACE_OMITTED "[omitted]"
#define TRACE_HIDDEN "[hidden]"
#define TRACE_CUT " [truncated]"

static void trace_add(struct trace_row *r, const char *text)
{
    if (r->truncated) return;
    size_t used = strlen(r->detail), n = strlen(text);
    if (used + n + sizeof(TRACE_CUT) > sizeof(r->detail)) {
        if (used + sizeof(TRACE_CUT) > sizeof(r->detail))
            used = sizeof(r->detail) - sizeof(TRACE_CUT);
        memcpy(r->detail + used, TRACE_CUT, sizeof(TRACE_CUT));
        r->truncated = 1;
        return;
    }
    memcpy(r->detail + used, text, n + 1u);
}

static int trace_member(const char *s, const char *set)
{
    size_t n = strlen(s);
    while (*set) {
        const char *end = strchr(set, ' ');
        size_t len = end ? (size_t)(end - set) : strlen(set);
        if (n == len && !memcmp(s, set, n)) return 1;
        if (!end) break;
        set = end + 1;
    }
    return 0;
}

static int trace_digit(unsigned char c) { return c >= '0' && c <= '9'; }
static int trace_hex(unsigned char c)
{
    if (trace_digit(c)) return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

/* Decode only complete, short ASCII tokens into temporary scratch. Overlong,
 * non-ASCII, escaped delimiters and double-encoded inputs cannot become keys. */
static int trace_token(char *out, size_t size, const unsigned char *p,
                       const unsigned char *end, int json)
{
    size_t n = 0;
    while (p < end) {
        unsigned char c = *p++;
        if (!json && c == '%') {
            if (end - p < 2 || trace_hex(p[0]) < 0 || trace_hex(p[1]) < 0) return 0;
            c = (unsigned char)(trace_hex(p[0]) * 16 + trace_hex(p[1]));
            p += 2;
        }
        if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
        if (n + 1u >= size || !((c >= 'a' && c <= 'z') || trace_digit(c) ||
                                  c == '_' || c == '-' || c == '.')) return 0;
        out[n++] = (char)c;
    }
    out[n] = 0;
    return n != 0;
}

static int trace_number(const char *s, unsigned limit)
{
    if (!*s || (s[0] == '0' && s[1])) return 0;
    unsigned n = 0;
    for (; *s; ++s) {
        if (!trace_digit((unsigned char)*s)) return 0;
        n = n * 10u + (unsigned)(*s - '0');
        if (n > limit) return 0;
    }
    return 1;
}

static int trace_version(const char *s)
{
    if (*s == 'v') ++s;
    unsigned parts = 1, digits = 0;
    for (; *s; ++s) {
        if (*s == '.' && digits) {
            if (++parts > 4u) return 0;
            digits = 0;
        } else if (!trace_digit((unsigned char)*s) || ++digits > 3u) return 0;
    }
    return digits != 0;
}

static int trace_arch(const char *v)
{
    return trace_member(v, "x86 x86_64 x64 i386 i686 amd64 arm arm64 armhf armel armv7 armv7l "
                           "aarch64 aarch64_cortex-a53 mips mipsel mips64 mips64el riscv64 "
                           "ppc64le s390x all noarch universal");
}

static const char *trace_sensitive(const char *key)
{
    static const char *const sensitive[] = {
        "password", "pass", "pwd", "pin", "otp", "secret", "token", "auth",
        "cookie", "session", "bearer", "jwt", "key", "signature", "sign",
        "ticket", "credential", "csrf", "nonce", "code", "sid", "email", "phone",
        "user", "address", "device", "login", "account", "name", "url", "redirect",
        "message", "chat", "private", "contact", "payment", "card", "content", "identity", "text"
    };
    for (unsigned i = 0; i < sizeof(sensitive) / sizeof(sensitive[0]); ++i)
        if (strstr(key, sensitive[i])) {
            if (i < 5u) return "password";
            if (i < 20u) return "token";
            return "private";
        }
    return NULL;
}

static int trace_safe_value(const char *key, const char *v)
{
    if (trace_member(key, "page pages p limit offset size count pagesize page_size page-size "
                          "per_page perpage pageindex page_index skip take start end max min "
                          "width height quality level retries timeout priority port status"))
        return trace_number(v, 99999);
    if (trace_member(key, "version ver v api_version api-version")) return trace_version(v);
    if (trace_member(key, "arch architecture target cpu")) return trace_arch(v);
    if (trace_member(key, "os platform system"))
        return trace_member(v, "linux freebsd windows win32 win64 android macos ios darwin openwrt "
                               "ubuntu debian archlinux alpine fedora centos redhat");
    if (trace_member(key, "lang locale language"))
        return trace_member(v, "en en-us en_us en-gb zh zh-cn zh_cn zh-tw zh_tw zh-hk ja fr de es ru ko");
    if (trace_member(key, "enabled active debug verbose force refresh cache secure recursive "
                          "include_deleted compressed update preview dry_run signed"))
        return trace_member(v, "0 1 true false yes no on off");
    if (trace_member(key, "type format protocol proto sort sort_by order order_by direction "
                          "method method_name action mode op category channel branch filter "
                          "release distro mirror repo state source compression transport"))
        return trace_member(v, "json xml yaml text html csv binary raw png jpeg jpg webp gif svg "
                               "deb rpm ipk tar gz zip xz zst gzip br deflate none auto full delta "
                               "list search get post put patch delete check update sync download "
                               "upload install status ping health info query request response "
                               "package packages repo repository archive release releases stable "
                               "beta alpha edge main testing latest production dev public default "
                               "linux openwrt ubuntu debian alpine https http tcp udp ipv4 ipv6 "
                               "asc desc ascending descending size date name time version newest "
                               "oldest all true false on off online offline success error ok");
    return 0;
}


/* Values have to fit a field-specific allowlist. For everything else show
 * only a short identifier and its type. Never render a private subtree. */
struct trace_parse {
    struct trace_row *row;
    unsigned nodes, known;
    int cut, strict;
};

static int trace_key(struct trace_parse *t, const char *k)
{
    const char *sensitive = *k ? trace_sensitive(k) : "private";
    size_t n = strlen(k);
    int plain = n <= 12u && *k >= 'a' && *k <= 'z' &&
                strspn(k, "abcdefghijklmnopqrstuvwxyz_-") == n;
    trace_add(t->row, sensitive ? sensitive : plain ? k : "field");
    trace_add(t->row, "=");
    if (sensitive) {
        trace_add(t->row, TRACE_HIDDEN);
        t->row->redacted = 1;
    }
    return !sensitive;
}

static void trace_value(struct trace_parse *t, const char *k, const char *v, const char *kind)
{
    if (k && *v && trace_safe_value(k,v)) {
        trace_add(t->row, v);
        ++t->known;
    } else {
        trace_add(t->row, TRACE_HIDDEN);
        trace_add(t->row, kind);
        t->row->redacted = 1;
    }
}

static void trace_ws(const unsigned char **p, const unsigned char *end)
{
    while (*p < end && (**p == ' ' || **p == '\n' || **p == '\t' || **p == '\r')) ++*p;
}

static int trace_unicode(const unsigned char **p, const unsigned char *end, unsigned *code)
{
    if (end - *p < 4) return 0;
    *code = 0;
    for (unsigned i = 0; i < 4; ++i) {
        int d = trace_hex(*(*p)++);
        if (d < 0) return 0;
        *code = *code * 16u + (unsigned)d;
    }
    return 1;
}

/* Parse the entire string, validating UTF-8 and JSON escapes. Only a short
 * ASCII token may survive into allowlist comparison. Never copy prose. */
static int trace_string(const unsigned char **p, const unsigned char *end, char token[33])
{
    if (*p == end || *(*p)++ != '"') return 0;
    size_t n = 0;
    int plain = 1;
    while (*p < end) {
        unsigned c = *(*p)++;
        if (c == '"') { token[plain ? n : 0] = 0; return 1; }
        if (c < 0x20u) return 0;
        if (c == '\\') {
            if (*p == end) return 0;
            c = *(*p)++;
            if (c == 'u') {
                if (!trace_unicode(p,end,&c)) return 0;
                if (c >= 0xd800u && c < 0xdc00u) {
                    if (end - *p < 6 || memcmp(*p,"\\u",2)) return 0;
                    *p += 2;
                    if (!trace_unicode(p,end,&c) || c < 0xdc00u || c > 0xdfffu) return 0;
                } else if (c >= 0xdc00u && c <= 0xdfffu) return 0;
            } else if (!c || !strchr("\"\\/bfnrt", (int)c)) return 0;
            else plain = 0;
        } else if (c >= 0x80u) {
            if (c < 0xc2u || c > 0xf4u) return 0;
            unsigned need = c < 0xe0u ? 1u : c < 0xf0u ? 2u : 3u;
            if ((size_t)(end-*p) < need || (c == 0xe0u && **p < 0xa0u) ||
                (c == 0xedu && **p >= 0xa0u) || (c == 0xf0u && **p < 0x90u) ||
                (c == 0xf4u && **p >= 0x90u)) return 0;
            while (need--) if ((*(*p)++ & 0xc0u) != 0x80u) return 0;
        }
        if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
        if (n >= 32 || !((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
                         c == '_' || c == '-' || c == '.')) plain = 0;
        if (plain) token[n++] = (char)c;
    }
    return 0;
}

static const char *trace_scalar(const unsigned char *p, const unsigned char *end)
{
    if (p == end) return NULL;
    if (end-p == 4 && !memcmp(p,"null",4)) return "(null)";
    if ((end-p == 4 && !memcmp(p,"true",4)) || (end-p == 5 && !memcmp(p,"false",5)))
        return "(bool)";
    if (*p == '-') ++p;
    if (p == end || !trace_digit(*p)) return NULL;
    if (*p == '0') ++p;
    else while (p < end && trace_digit(*p)) ++p;
    if (p < end && *p == '.') {
        ++p;
        if (p == end || !trace_digit(*p)) return NULL;
        while (p < end && trace_digit(*p)) ++p;
    }
    if (p < end && (*p == 'e' || *p == 'E')) {
        ++p;
        if (p < end && (*p == '-' || *p == '+')) ++p;
        if (p == end || !trace_digit(*p)) return NULL;
        while (p < end && trace_digit(*p)) ++p;
    }
    return p == end ? "(number)" : NULL;
}

/* Validate omitted members as well. An invalid suffix discards the entire
 * region. Recursion, token count, region bytes and output are all bounded. */
static int trace_json(struct trace_parse *t, const unsigned char **pos,
                      const unsigned char *end, unsigned depth, int show, const char *key)
{
    const unsigned char *p = *pos;
    trace_ws(&p,end);
    if (p == end || depth > 8u || ++t->nodes > 64u) return 0;
    char buf[33] = {0};
    int ok = 0;
    if (*p == '{' || *p == '[') {
        int object = *p++ == '{';
        unsigned char close = object ? '}' : ']';
        if (show) trace_add(t->row, object ? "{" : "[");
        trace_ws(&p,end);
        if (p == end) goto done;
        if (*p != close) for (unsigned i = 0;; ++i) {
            int visible = show && i < (object ? TRACE_FIELD_COUNT : 4u);
            if (visible && i) trace_add(t->row,", ");
            if (show && i == (object ? TRACE_FIELD_COUNT : 4u)) {
                trace_add(t->row,", [...]");
                t->cut = 1;
                t->row->redacted = 1;
            }
            if (object) {
                trace_ws(&p,end);
                if (!trace_string(&p,end,buf)) goto done;
                trace_ws(&p,end);
                if (p == end || *p++ != ':') goto done;
                if (visible) visible = trace_key(t,buf);
            }
            if (!trace_json(t,&p,end,depth+1u,visible,object ? buf : NULL)) goto done;
            trace_ws(&p,end);
            if (p == end) goto done;
            if (*p == close) break;
            if (*p++ != ',') goto done;
        }
        ++p;
        if (show) trace_add(t->row, object ? "}" : "]");
    } else {
        const char *kind = "(string)";
        if (*p == '"') {
            if (!trace_string(&p,end,buf)) goto done;
        } else {
            const unsigned char *start = p;
            while (p < end && *p != ',' && *p != '}' && *p != ']' && *p > 0x20u) ++p;
            kind = trace_scalar(start,p);
            if (!kind) goto done;
            if (!trace_token(buf,sizeof(buf),start,p,1)) buf[0] = 0;
        }
        if (show) trace_value(t,key,buf,kind);
    }
    *pos = p;
    ok = 1;
done:
    wipe(buf,sizeof(buf));
    return ok;
}

/* The delimiters belong to the wire format. Never decode percent escapes
 * twice or split a decoded value again. UDP generic KV has a stricter gate. */
static int trace_form_fields(struct trace_parse *t, const unsigned char *p, const unsigned char *end)
{
    unsigned fields = 0;
    int first = 1;
    for (;;) {
        const unsigned char *k = p, *eq = NULL;
        int valid = 1;
        while (p < end && *p != '&') {
            if (*p <= 0x20u || *p >= 0x7fu || *p == '#' || *p == ';') valid = 0;
            if (*p == '%') {
                if (end - p < 3 || trace_hex(p[1]) < 0 || trace_hex(p[2]) < 0) valid = 0;
                else p += 2;
            } else if (*p == '=' && !eq) eq = p;
            ++p;
        }
        if (!first) trace_add(t->row, "&");
        first = 0;
        if (fields >= TRACE_FIELD_COUNT) {
            if (t->strict) return 0;
            trace_add(t->row, TRACE_OMITTED);
            t->cut = t->row->redacted = 1;
            return 1;
        }
        if (!valid || k == p || eq == k || !eq) {
            if (t->strict) return 0;
            /* A bare segment could itself be an opaque credential. */
            int flag = valid && k != p && !eq;
            trace_add(t->row,flag ? "flag=[present]" : TRACE_OMITTED);
            t->row->redacted = 1;
            fields += flag;
        } else {
            ++fields;
            char name[33] = {0}, value[33] = {0};
            if (!trace_token(name,sizeof(name),k,eq,0)) name[0] = 0;
            if (!trace_token(value,sizeof(value),eq+1,p,0)) value[0] = 0;
            if (trace_key(t,name)) {
                if (eq+1 == p) trace_add(t->row,"[empty]");
                else trace_value(t,name,value,"");
            }
            wipe(name,sizeof(name));
            wipe(value,sizeof(value));
        }
        if (p == end) return 1;
        ++p;
    }
}

static int trace_parse_fields(struct trace_row *row, const unsigned char *data, size_t len,
                              int is_json, int require_known)
{
    if (!data || !len || len > TRACE_FIELD_BYTES) return 0;
    struct trace_row tmp = {0};
    struct trace_parse t = { .row = &tmp, .strict = require_known };
    const unsigned char *end = data + len;
    int ok;
    if (is_json) {
        trace_ws(&data,end);
        ok = data < end && (*data == '{' || *data == '[') && trace_json(&t,&data,end,0,1,NULL);
        trace_ws(&data,end);
        ok = ok && data == end;
    } else ok = trace_form_fields(&t,data,end);
    if (require_known && !t.known) ok = 0;
    if (ok) {
        trace_add(row,tmp.detail);
        row->redacted |= tmp.redacted;
        row->truncated |= tmp.truncated || t.cut;
    }
    wipe(&tmp,sizeof(tmp));
    return ok;
}

static inline int trace_fields(struct trace_row *row, const unsigned char *data, size_t len, int json)
{ return trace_parse_fields(row,data,len,json,0); }

static inline int trace_fields_known(struct trace_row *row, const unsigned char *data, size_t len, int json)
{ return trace_parse_fields(row,data,len,json,1); }
#endif
