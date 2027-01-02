/* SPDX-License-Identifier: GPL-2.0-only */
/* Project the validated first HTTP request into display fields. The engine
 * owns reassembly and Host validation. Do not extend its sample lifetime. */
#ifndef FLOWLOOM_TRACE_HTTP_H
#define FLOWLOOM_TRACE_HTTP_H

static void trace_path(struct trace_row *r, const unsigned char *p, const unsigned char *end)
{
    while (p < end && !r->truncated) {
        if (*p == '/') { trace_add(r,"/"); ++p; continue; }
        const unsigned char *start = p, *dot = NULL;
        while (p < end && *p != '/') {
            if (*p == '.') dot = p;
            ++p;
        }
        char word[33] = {0};
        if (trace_token(word,sizeof(word),start,p,0) &&
            (trace_member(word, "api rest rpc public static assets resource resources files file "
                                "api.json index index.html index.htm index.php favicon.ico robots.txt "
                                "search list meta metadata status ping health healthz version info "
                                "get query check update updates download downloads upload config "
                                "data releases release archive archives packages package repos "
                                "repo repository stable testing latest dist dists pool main base "
                                "binary source debian ubuntu openwrt alpine mirrors mirror linux "
                                "arm64 os images image media css js fonts icons app apps") ||
             (word[0] == 'v' && trace_version(word)) || trace_arch(word))) {
            trace_add(r,word);
        } else {
            trace_add(r,TRACE_HIDDEN);
            r->redacted = 1;
            const char *ext = dot && dot > start ? http_ext(dot+1,(size_t)(p-dot-1)) : "";
            if (*ext) { trace_add(r,"."); trace_add(r,ext); }
        }
        wipe(word,sizeof(word));
    }
}

static int trace_equal(const unsigned char *p, const unsigned char *end, const char *s)
{ return (size_t)(end-p) == strlen(s) && !strncasecmp((const char *)p,s,(size_t)(end-p)); }

static void trace_trim(const unsigned char **p, const unsigned char **end)
{
    while (*p < *end && (**p == ' ' || **p == '\t')) ++*p;
    while (*p < *end && ((*end)[-1] == ' ' || (*end)[-1] == '\t')) --*end;
}

enum trace_mime { TRACE_OTHER, TRACE_JSON, TRACE_FORM };

static enum trace_mime trace_content_type(const unsigned char *p, const unsigned char *end)
{
    const unsigned char *semi = memchr(p,';',(size_t)(end-p));
    if (semi) {
        const unsigned char *charset = semi+1;
        trace_trim(&charset,&end);
        if (!trace_equal(charset,end,"charset=utf-8") &&
            !trace_equal(charset,end,"charset=\"utf-8\"")) return TRACE_OTHER;
        end = semi;
        trace_trim(&p,&end);
    }
    if (trace_equal(p,end,"application/json")) return TRACE_JSON;
    if (trace_equal(p,end,"application/x-www-form-urlencoded")) return TRACE_FORM;
    return TRACE_OTHER;
}

static void trace_header(struct trace_row *r, const char *name, const char *value)
{
    trace_add(r,"\n");
    trace_add(r,name);
    trace_add(r,": ");
    trace_add(r,value ? value : TRACE_HIDDEN);
    if (!value) r->redacted = 1;
}

/* Entire header values must match, except a recognized User-Agent family.
 * Preserve order while collapsing private or unfamiliar headers. */
static const char *trace_header_value(const unsigned char *p, const unsigned char *end,
                                      const char *const *allowed, int prefix)
{
    for (; *allowed; ++allowed) {
        size_t n = strlen(*allowed);
        if ((size_t)(end-p) < n || strncasecmp((const char *)p,*allowed,n)) continue;
        if ((size_t)(end-p) == n || (prefix && p[n] == '/')) return *allowed;
    }
    return NULL;
}

struct trace_body {
    unsigned length, have_length, have_type;
    enum trace_mime type;
    int invalid, encoded, other;
};

static void trace_http_header(struct trace_row *r, struct trace_body *b,
                              const unsigned char *line, const unsigned char *colon,
                              const unsigned char *end)
{
    const unsigned char *p = colon+1;
    trace_trim(&p,&end);
    static const char *const conn[] = {"keep-alive","close","upgrade",NULL};
    static const char *const accept[] = {"*/*","application/json","text/html","text/plain",
                                         "application/octet-stream","application/xml",NULL};
    static const char *const enc[] = {"gzip","br","gzip, deflate","gzip, deflate, br",
                                     "gzip, deflate, br, zstd","identity",NULL};
    static const char *const agents[] = {"curl","Wget","Mozilla","okhttp","Go-http-client",
                                         "python-requests","apt","Debian APT-HTTP","opkg",NULL};
    if (trace_equal(line,colon,"Host")) trace_header(r,"Host",r->host);
    else if (trace_equal(line,colon,"Content-Type")) {
        if (b->have_type++) b->invalid = 1;
        b->type = trace_content_type(p,end);
        trace_header(r,"Content-Type",b->type == TRACE_JSON ? "application/json" :
                     b->type == TRACE_FORM ? "application/x-www-form-urlencoded" : NULL);
    } else if (trace_equal(line,colon,"Content-Length")) {
        char length[11] = {0};
        if (b->have_length++ || !trace_token(length,sizeof(length),p,end,1) ||
            !trace_number(length,99999999)) {
            b->invalid = 1;
            trace_header(r,"Content-Length",NULL);
        } else {
            b->length = (unsigned)strtoul(length,NULL,10);
            trace_header(r,"Content-Length",length);
        }
        wipe(length,sizeof(length));
    } else if (trace_equal(line,colon,"Content-Encoding") ||
               trace_equal(line,colon,"Transfer-Encoding")) {
        b->encoded = 1;
        trace_header(r,trace_equal(line,colon,"Content-Encoding") ?
                     "Content-Encoding" : "Transfer-Encoding",NULL);
    } else if (trace_equal(line,colon,"Connection"))
        trace_header(r,"Connection",trace_header_value(p,end,conn,0));
    else if (trace_equal(line,colon,"Accept"))
        trace_header(r,"Accept",trace_header_value(p,end,accept,0));
    else if (trace_equal(line,colon,"Accept-Encoding"))
        trace_header(r,"Accept-Encoding",trace_header_value(p,end,enc,0));
    else if (trace_equal(line,colon,"User-Agent")) {
        trace_header(r,"User-Agent",trace_header_value(p,end,agents,1));
        r->redacted = 1;
    } else if (trace_equal(line,colon,"Cookie")) trace_header(r,"Cookie",NULL);
    else if (trace_equal(line,colon,"Authorization")) trace_header(r,"Authorization",NULL);
    else if (trace_equal(line,colon,"Referer")) trace_header(r,"Referer",NULL);
    else if (trace_equal(line,colon,"Origin")) trace_header(r,"Origin",NULL);
    else if (!b->other++) trace_header(r,"Other headers",NULL);
}

static void trace_http_body(struct trace_row *r, const struct trace_body *b,
                            const unsigned char *data, size_t available)
{
    const char *why;
    int cut = 0;
    if (b->encoded) why = "encoded";
    else if (b->invalid) why = "ambiguous headers";
    else if (!b->have_length && available) why = "no length";
    else if (!b->length) return;
    else if (b->length > TRACE_FIELD_BYTES) { cut = 1; why = "over 512 bytes"; }
    else if (b->length > available) { cut = 1; why = "incomplete sample"; }
    else if (!b->type) why = "unsupported type";
    else {
        trace_add(r,"\n\n");
        /* Ignore any bytes after this entity, including pipelined requests. */
        if (trace_fields(r,data,b->length,b->type == TRACE_JSON)) return;
        why = "invalid or over budget";
    }
    trace_add(r,"\nBody ");
    trace_add(r,TRACE_OMITTED);
    trace_add(r," ");
    trace_add(r,why);
    r->redacted = 1;
    if (cut) r->truncated = 1;
}

static int trace_http_request(struct trace_row *r, const struct flowloom_engine *h)
{
    const unsigned char *end = h->bytes + h->max_end;
    const unsigned char *sp = memchr(h->bytes,' ',h->max_end);
    if (!sp || sp+1 == end || sp[1] != '/') return 0;
    const char *method = http_method(h->bytes,(size_t)(sp-h->bytes));
    if (!method) return 0;
    const unsigned char *p = sp+1, *target_end = memchr(p,' ',(size_t)(end-p));
    if (!target_end || end-target_end < 11 || memcmp(target_end," HTTP/1.1\r\n",11)) return 0;
    const unsigned char *fragment = memchr(p,'#',(size_t)(target_end-p));
    const unsigned char *finish = fragment ? fragment : target_end;
    const unsigned char *query = memchr(p,'?',(size_t)(finish-p));
    strcpy(r->protocol,"HTTP");
    trace_add(r,method);
    trace_add(r," ");
    trace_path(r,p,query ? query : finish);
    snprintf(r->summary,sizeof(r->summary),"%.*s",(int)sizeof(r->summary)-1,r->detail);
    int cut = 0;
    if (query && !r->truncated) {
        trace_add(r,"?");
        size_t len = (size_t)(finish-query-1);
        struct trace_row fields = {0};
        if (len && !trace_fields(&fields,query+1,len,0)) {
            trace_add(r,TRACE_OMITTED);
            cut = len > TRACE_FIELD_BYTES;
            r->redacted = 1;
        } else {
            trace_add(r,fields.detail);
            r->redacted |= fields.redacted;
            cut = fields.truncated;
        }
        wipe(&fields,sizeof(fields));
    }
    if (fragment) { trace_add(r,"#[hidden]"); r->redacted = 1; }
    trace_add(r," HTTP/1.1");
    struct trace_body body = {0};
    p = target_end + 11;
    while (p < end) {
        const unsigned char *cr = memchr(p,'\r',(size_t)(end-p));
        if (!cr || cr+1 >= end || cr[1] != '\n') return 0;
        if (cr == p) {
            if (!r->truncated) trace_http_body(r,&body,cr+2,(size_t)(end-cr-2));
            if (cut) r->truncated = 1;
            return 1;
        }
        const unsigned char *colon = memchr(p,':',(size_t)(cr-p));
        if (!colon) return 0;
        if (!r->truncated) trace_http_header(r,&body,p,colon,cr);
        p = cr+2;
    }
    return 0;
}
#endif
