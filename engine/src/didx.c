/* SPDX-License-Identifier: GPL-2.0-only */
#include "didx.h"

typedef uint8_t byte;
typedef uint32_t u32;
enum { HLEN=64, ENTRY=12, SLOT=8, CLAUSE=12, EXACT=1, CHILD=2 };
enum { HASH=0, BINARY=1, LINEAR=2 };

static inline u32 le16(const byte *p) { return p[0] | ((u32)p[1]<<8); }
static inline u32 le32(const byte *p) { return le16(p) | (le16(p+2)<<16); }

u32 didx_crc32(const byte *p, size_t n) {
    u32 table[256], c=~(u32)0;
    for (u32 i=0; i<256; ++i) {
        u32 v=i;
        for (unsigned j=0; j<8; ++j) v=(v>>1)^((v&1)?0xedb88320u:0);
        table[i]=v;
    }
    for (size_t i=0; i<n; ++i) {
        byte b=(i>=60 && i<64)?0:p[i];
        c=(c>>8)^table[(c^b)&255];
    }
    return ~c;
}

static int compare_name(const byte *a, u32 an, const byte *b, u32 bn) {
    for (u32 i=0; i<an && i<bn; ++i)
        if (a[i]!=b[i]) return (int)a[i]-(int)b[i];
    return (int)an-(int)bn;
}

/* Reverse bytes to reuse the running value at DNS label boundaries. */
static inline u32 hash_step(u32 h, byte c) { return (h^c)*16777619u; }
static inline u32 finish(u32 h) { return h^(h>>16); }
static inline u32 hash_name(const byte *s, u32 n) {
    u32 h=2166136261u;
    while (n) h=hash_step(h,s[--n]);
    return finish(h);
}
/* A 253-byte name with nonempty labels and a two-byte TLD has at most
 * 125 dots. Keep suffix hashes on the stack, never in shared mutable state. */
struct cuts {
    u32 used, hashes[126];
    byte pos[126];
};
/* Normalize and hash in one right-to-left pass. Save hashes only on label
 * boundaries when the image contains subdomain rules. Return 0 on failure. */
static inline u32 canonical(const byte *s, size_t n, byte *out, u32 *hash, struct cuts *cuts) {
    if (!n || n>254) return 0;
    if (s[n-1]=='.') --n;
    if (!n || n>253) return 0;
    u32 h=2166136261u, label=0, seen_dot=0, alpha=1;
    for (u32 i=(u32)n; i>0; ) {
        unsigned c=s[--i];
        if ((c|32u)-'a'<26u) c|=32u;
        else if (c=='.') {
            if (!label || out[i+1]=='-') return 0;
            if (!seen_dot) {
                const byte *tld=out+i+1;
                if (label<2 || (!alpha && !(label>4 && tld[0]=='x' && tld[1]=='n' && tld[2]=='-' && tld[3]=='-'))) return 0;
            }
            if (seen_dot && cuts) {
                if (cuts->used>=126) return 0;
                cuts->pos[cuts->used]=(byte)(i+1);
                cuts->hashes[cuts->used++]=finish(h);
            }
            label=0; seen_dot=1;
        } else {
            if (!(c>='0' && c<='9') && !(c=='-' && label)) return 0;
            alpha=0;
        }
        if (c!='.' && ++label>63) return 0;
        out[i]=(byte)c;
        h=hash_step(h,(byte)c);
    }
    if (!seen_dot || !label || out[0]=='-') return 0;
    if (hash) *hash=finish(h);
    return (u32)n;
}

size_t didx_normalize(char out[254], const char *host, size_t len) {
    if (!out) return 0;
    u32 n=host?canonical((const byte *)host,len,(byte *)out,NULL,NULL):0;
    out[n]='\0';
    return n;
}

static inline const byte *hashed(const struct didx *d, const byte *key, u32 n, u32 h) {
    for (u32 i=0; i<d->probes; ++i) {
        const byte *slot=d->slot+SLOT*((h+i)&d->mask);
        u32 ref=le32(slot+4);
        if (!ref) break;
        if (le32(slot)!=h) continue;
        const byte *e=d->entry+ENTRY*(ref-1);
        if (e[10]==n && !compare_name(d->pool+le32(e),n,key,n)) return e;
    }
    return NULL;
}

int didx_open(struct didx *view, const void *image, size_t size, u32 space) {
    const byte *b=(const byte *)image;
    if (!view || !b || size<HLEN || size>(64u<<20) ||
        (space!=DIDX_TEST && space!=DIDX_FLOWLOOM)) return 0;
    if (b[0]!='D' || b[1]!='I' || b[2]!='D' || b[3]!='X' || le32(b+4)!=1 ||
        le32(b+8)!=size || le32(b+12)!=space || le32(b+56)!=0) return 0;
    u32 hosts=le32(b+16), cap=le32(b+20), rules=le32(b+24), sub=le32(b+28);
    u32 pool=le32(b+48), probes=le32(b+52);
    if (!hosts || hosts>rules || rules>1000000 || sub>rules || cap<hosts ||
        cap>(1u<<22) || (cap&(cap-1)) || probes<1 || probes>16 || pool>size) return 0;
    /* Counts are now small enough for all the following products and sums. */
    u32 so=HLEN+ENTRY*hosts, co=so+SLOT*cap, po=co+CLAUSE*rules;
    if (le32(b+32)!=HLEN || le32(b+36)!=so || le32(b+40)!=co || le32(b+44)!=po ||
        po+pool!=size || didx_crc32(b,size)!=le32(b+60)) return 0;
    struct didx d={b+HLEN,b+so,b+co,b+po,space,hosts,cap-1,probes,sub};
    u32 used=0;
    for (u32 i=0; i<cap; ++i) {
        const byte *s=d.slot+SLOT*i;
        u32 ref=le32(s+4);
        if (ref>hosts || (!ref && le32(s))) return 0;
        used+=ref!=0;
    }
    if (used!=hosts) return 0;
    u32 pos=0, first=0, seen_sub=0;
    for (u32 i=0; i<hosts; ++i) {
        const byte *e=d.entry+ENTRY*i;
        u32 count=le16(e+8), n=e[10], flags=0;
        if (!count || count>32 || first+count>rules || le32(e+4)!=first ||
            !n || n>253 || pos+n>pool || le32(e)!=pos) return 0;
        const byte *name=d.pool+pos;
        byte tmp[253];
        if (canonical(name,n,tmp,NULL,NULL)!=n || compare_name(name,n,tmp,n)) return 0;
        if (i) {
            const byte *prev=e-ENTRY;
            if (compare_name(d.pool+le32(prev),prev[10],name,n)>=0) return 0;
        }
        for (u32 j=0; j<count; ++j) {
            const byte *r=d.clause+CLAUSE*(first+j);
            if (!le32(r) || !le32(r+4) || r[10]<1 || r[10]>3 ||
                (r[11]!=EXACT && r[11]!=CHILD)) return 0;
            seen_sub+=r[11]==CHILD;
            flags|=r[11];
        }
        if (flags!=e[11]) return 0;
        pos+=n; first+=count;
    }
    if (pos!=pool || first!=rules || seen_sub!=sub) return 0;
    /* Only follow slot references after validating ALL of the entry bounds. */
    for (u32 i=0; i<hosts; ++i) {
        const byte *e=d.entry+ENTRY*i;
        const byte *s=d.pool+le32(e);
        if (hashed(&d,s,e[10],hash_name(s,e[10]))!=e) return 0;
    }
    *view=d;
    return 1;
}

#ifdef DIDX_COMPARE
/* Two control algorithms read the same name and clause tables. */
static const byte *control(const struct didx *d,const byte *key,u32 n,unsigned method) {
    if (method==LINEAR) {
        for (u32 i=0; i<d->hosts; ++i) {
            const byte *e=d->entry+ENTRY*i;
            if (e[10]==n && !compare_name(d->pool+le32(e),n,key,n)) return e;
        }
    } else {
        u32 lo=0, hi=d->hosts;
        while (lo<hi) {
            u32 mid=lo+(hi-lo)/2;
            const byte *e=d->entry+ENTRY*mid;
            int c=compare_name(d->pool+le32(e),e[10],key,n);
            if (!c) return e;
            if (c<0) lo=mid+1; else hi=mid;
        }
    }
    return NULL;
}
#endif

static inline int decide(const struct didx *d,const byte *e,u32 kind,
                         u32 evidence,u32 port,struct didx_result *out) {
    if (!e || !(e[11]&kind)) return DIDX_MISS;
    u32 best=0, app=0, rule=0, conflict=0;
    const byte *r=d->clause+CLAUSE*le32(e+4);
    for (u32 i=0; i<le16(e+8); ++i,r+=CLAUSE) {
        u32 p=le16(r+8);
        if (r[11]!=kind || !(r[10]&evidence) || (p && p!=port)) continue;
        u32 score=1+2*(p!=0)+(r[10]==evidence);
        if (score>best) {
            best=score; app=le32(r); rule=le32(r+4); conflict=0;
        } else if (score==best) {
            if (le32(r)!=app) conflict=1;
            else if (le32(r+4)<rule) rule=le32(r+4);
        }
    }
    if (!best) return DIDX_MISS;
    if (conflict) return DIDX_CONFLICT;
    out->app_id=app; out->rule_id=rule;
    return DIDX_HIT;
}

static inline int query(const struct didx *d,const char *host,size_t len,
                        u32 evidence,u32 port,struct didx_result *out,unsigned method,byte *s) {
    if (!out) return DIDX_INVALID;
    out->app_id=out->rule_id=0;
    if (!host || !d || !d->entry || !d->hosts || !port || port>65535 ||
        (evidence!=1 && evidence!=2))
        return DIDX_INVALID;
    u32 full=0;
    struct cuts cuts;
    cuts.used=0;
    u32 n=canonical((const byte *)host,len,s,method==HASH?&full:NULL,
                    method==HASH && d->children?&cuts:NULL);
    s[n]=0;
    if (!n) return DIDX_INVALID;
    const byte *e=NULL;
#ifdef DIDX_COMPARE
    if (method!=HASH) {
        e=control(d,s,n,method);
        int rc=decide(d,e,EXACT,evidence,port,out);
        if (rc!=DIDX_MISS || !d->children) return rc;
        /* No rules can be single-label names. Avoid an extra TLD search
         * in the two controls, just as the hash lookup skips that case. */
        u32 limit=n;
        while (limit && s[limit-1]!='.') --limit;
        for (u32 i=1; i<limit; ++i) if (s[i-1]=='.') {
            e=control(d,s+i,n-i,method);
            rc=decide(d,e,CHILD,evidence,port,out);
            if (rc!=DIDX_MISS) return rc;
        }
        return DIDX_MISS;
    }
#else
    (void)method;
#endif
    e=hashed(d,s,n,full);
    int rc=decide(d,e,EXACT,evidence,port,out);
    if (rc!=DIDX_MISS) return rc;
    /* Exact first, then the longest matching strict ancestor. */
    while (cuts.used) {
        u32 j=--cuts.used;
        u32 pos=cuts.pos[j];
        e=hashed(d,s+pos,n-pos,cuts.hashes[j]);
        rc=decide(d,e,CHILD,evidence,port,out);
        if (rc!=DIDX_MISS) return rc;
    }
    return DIDX_MISS;
}

int didx_resolve(const struct didx *d,const char *host,size_t len,
                 u32 evidence,u32 port,struct didx_result *out,char normalized[254]) {
    if (!normalized) return DIDX_INVALID;
    if (!host || !d || !out || !port || port>65535 ||
        (evidence!=DIDX_TLS_TCP && evidence!=DIDX_HTTP_TCP)) {
        normalized[0]=0;
        if (out) out->app_id=out->rule_id=0;
        return DIDX_INVALID;
    }
    if (!d->entry || !d->hosts) {
        out->app_id=out->rule_id=0;
        return didx_normalize(normalized,host,len)?DIDX_MISS:DIDX_INVALID;
    }
    return query(d,host,len,evidence,port,out,HASH,(byte *)normalized);
}

int didx_lookup(const struct didx *d,const char *host,size_t len,
                u32 evidence,u32 port,struct didx_result *out) {
    byte s[254];
    return query(d,host,len,evidence,port,out,HASH,s);
}
#ifdef DIDX_COMPARE
int didx_compare(const struct didx *d,const char *host,size_t len,
                 u32 evidence,u32 port,struct didx_result *out,unsigned method) {
    byte s[254];
    return query(d,host,len,evidence,port,out,method,s);
}
#endif
