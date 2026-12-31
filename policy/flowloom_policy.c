/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#include "flowloom_policy.h"
#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <signal.h>
#include <stdarg.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <time.h>
#ifndef PATH_MAX
#define PATH_MAX 4096
#endif
#ifndef _WIN32
#include <arpa/inet.h>
#endif
#ifndef _WIN32
#include <sys/wait.h>
#include <sys/file.h>
#include <unistd.h>
#endif

#define RUNDIR "/var/run/flowloom-policy"
#define LEARN_FILE RUNDIR "/learn"
#define HEALTH_FILE RUNDIR "/health"
#define STATE_FILE RUNDIR "/state"


static void msg(char *e,size_t n,const char *f,...){va_list a;va_start(a,f);vsnprintf(e,n,f,a);va_end(a);}
static void cp(char*d,size_t n,const char*s){if(n){snprintf(d,n,"%s",s?s:"");}}
static int toks(char *line,char **v,int max){int n=0;char*p=line;while(n<max){while(isspace((unsigned char)*p))p++;if(!*p||*p=='#')break;v[n++]=p;while(*p&&!isspace((unsigned char)*p)&&*p!='#')p++;if(*p=='#'){*p=0;break;}if(*p)*p++=0;}return n;}
static int number(const char*s,long lo,long hi,long*out){char*e;long v;if(!s||!*s)return -1;errno=0;v=strtol(s,&e,0);if(errno||*e||v<lo||v>hi)return -1;*out=v;return 0;}
static int safe_name(const char*s,size_t max){size_t n;if(!s||(n=strlen(s))==0||n>=max)return 0;for(;*s;s++)if(!(isalnum((unsigned char)*s)||*s=='_'||*s=='-'||*s=='.'))return 0;return 1;}

/* The config accepts numeric literals only. No untrusted name reaches
   iproute2, a DNS lookup, or a shell-like nftables expression. */
static int address_family(const char *value,int prefix)
{
    char text[FL_STR];
    if(!value||!*value||strlen(value)>=sizeof text)return 0;
    memcpy(text,value,strlen(value)+1);
    char *slash=strchr(text,'/');
    if(slash){
        if(!prefix)return 0;
        *slash++=0;
        if(!*slash||strspn(slash,"0123456789")!=strlen(slash))return 0;
    }
    int family=strchr(text,':')?6:4;
    if(slash&&strtoul(slash,NULL,10)>(family==6?128u:32u))return 0;
#ifndef _WIN32
    unsigned char bytes[16];
    return inet_pton(family==6?AF_INET6:AF_INET,text,bytes)==1?family:0;
#else
    if(family==4){
        const char *p=text;
        for(int i=0;i<4;i++){
            char *end;
            if(!isdigit((unsigned char)*p)||(*p=='0'&&isdigit((unsigned char)p[1]))||
               strtoul(p,&end,10)>255||*end!=(i==3?0:'.'))return 0;
            if(i<3)p=end+1;
        }
        return 4;
    }
    const char *p=text;
    int fields=0,compressed=0;
    if(*p==':'){
        if(p[1]!=':')return 0;
        p+=2;compressed=1;
    }
    while(*p){
        size_t digits=strspn(p,"0123456789abcdefABCDEF");
        if(p[digits]=='.'){
            if(address_family(p,0)!=4)return 0;
            fields+=2;break;
        }
        if(!digits||digits>4)return 0;
        fields++;
        p+=digits;
        if(!*p)break;
        if(*p++!=':'||!*p)return 0;
        if(*p==':'){
            if(compressed)return 0;
            compressed=1;p++;
        }
    }
    return (compressed?fields<8:fields==8)?6:0;
#endif
}
static int find_wan(const FlConfig*c,int id){for(size_t i=0;i<c->nwans;i++)if(c->wans[i].id==id)return (int)i;return -1;}
static int find_group(const FlConfig*c,const char*n){for(size_t i=0;i<c->ngroups;i++)if(!strcmp(c->groups[i].name,n))return (int)i;return -1;}
static unsigned markval(const FlConfig*c,int id){return ((unsigned)id<<c->shift)&c->mask;}
static unsigned markclear(const FlConfig*c){return ~c->mask;}
static uint32_t topology_hash(const FlConfig*c){
    uint32_t h=2166136261u;
    #define HASH_BYTE(x) do{h^=(uint32_t)(unsigned char)(x);h*=16777619u;}while(0)
    #define HASH_TEXT(x) do{const char*_s=(x);while(*_s)HASH_BYTE(*_s++);HASH_BYTE(0);}while(0)
    #define HASH_U32(x) do{uint32_t _v=(uint32_t)(x);for(int _i=0;_i<4;_i++)HASH_BYTE((_v>>(_i*8))&0xffu);}while(0)
    HASH_TEXT(c->lan_if);HASH_TEXT(c->lan[0]);HASH_TEXT(c->lan[1]);
    HASH_U32(c->shift);HASH_U32(c->mask);HASH_U32(c->table_base);HASH_U32(c->rule_base);HASH_U32(c->nwans);
    for(size_t i=0;i<c->nwans;i++){const FlWan*w=&c->wans[i];HASH_U32(w->id);HASH_U32(w->family);HASH_U32(w->table);HASH_TEXT(w->ifname);HASH_TEXT(w->gateway);HASH_TEXT(w->local);HASH_TEXT(w->source);}
    #undef HASH_U32
    #undef HASH_TEXT
    #undef HASH_BYTE
    return h;
}

int fl_load(const char*path,FlConfig*c,char*err,size_t en){
    FILE*f;char line[1024],*v[40];unsigned ln=0;memset(c,0,sizeof(*c));c->shift=FL_SHIFT_DEFAULT;c->mask=0x0F000000u;c->table_base=1000;c->rule_base=11000;
    f=fopen(path,"rb");if(!f){msg(err,en,"open %s: %s",path,strerror(errno));return -1;}
    size_t size=0;
    int explicit_mask=0;
    for(;;){
        int n;
        int ch;
        size_t used=0;
        while((ch=fgetc(f))!=EOF){
            if(++size>FL_CFG_MAX||ch==0||used>=sizeof line-1){
                fclose(f);msg(err,en,"line %u invalid or oversized configuration",ln+1);return -1;
            }
            if(ch=='\n')break;
            line[used++]=(char)ch;
        }
        if(ch==EOF&&!used)break;
        line[used]=0;
        ln++;
        n=toks(line,v,40);
        if(!n)continue;
        for(int i=0;i<n;i++)if(strlen(v[i])>=FL_STR){
            fclose(f);msg(err,en,"line %u field too long",ln);return -1;
        }
        if((!strcmp(v[0],"wan")&&n>=6&&
            (strlen(v[n>=8?3:2])>=16||(n>=8&&strlen(v[2])>=32)))||
           (!strcmp(v[0],"group")&&n>=5&&
            (strlen(v[1])>=32||strlen(v[2])>=16||strlen(v[3])>=16))||
           ((!strcmp(v[0],"rule")||!strcmp(v[0],"fallback"))&&n==7&&
            (strlen(v[4])>=8||strlen(v[6])>=32))||
           (!strcmp(v[0],"service")&&n==3&&strlen(v[2])>=32)||
           (!strcmp(v[0],"default")&&n==2&&strlen(v[1])>=32)){
            fclose(f);msg(err,en,"line %u field too long",ln);return -1;
        }
        if(!strcmp(v[0],"lan")&&(n==3||n==4)&&!c->lan_if[0]){if(!safe_name(v[1],sizeof c->lan_if)){fclose(f);msg(err,en,"line %u invalid lan interface",ln);return -1;}cp(c->lan_if,sizeof c->lan_if,v[1]);cp(c->lan[0],sizeof c->lan[0],v[2]);if(n>3)cp(c->lan[1],sizeof c->lan[1],v[3]);}
        else if(!strcmp(v[0],"bypass")&&n==2&&c->nbypass<FL_MAX_BYPASS)cp(c->bypass[c->nbypass++],FL_STR,v[1]);
        else if(!strcmp(v[0],"mark")&&n==3){long a;char*end;errno=0;unsigned long b=strtoul(v[2],&end,0);if(errno||*end||!b||b>UINT_MAX||!isdigit((unsigned char)v[2][0])||number(v[1],0,INT_MAX,&a)){fclose(f);msg(err,en,"line %u invalid mark",ln);return -1;}if(a!=0){fclose(f);msg(err,en,"line %u mark base is not supported, use reserves",ln);return -1;}c->mask=(unsigned)b;explicit_mask=1;}
        else if(!strcmp(v[0],"reserves")&&n==4){long a,b,d;if(number(v[1],0,28,&a)||number(v[2],1000,30000,&b)||number(v[3],1000,30000,&d)){fclose(f);msg(err,en,"line %u invalid reserves",ln);return -1;}c->shift=(unsigned)a;if(!explicit_mask)c->mask=15u<<c->shift;c->table_base=(unsigned)b;c->rule_base=(unsigned)d;}
        else if(!strcmp(v[0],"default")&&n==2)cp(c->default_group,sizeof c->default_group,v[1]);
        else if(!strcmp(v[0],"wan")&&((n==6)||(n==8)||(n==9))&&c->nwans<FL_MAX_WANS){FlWan*w=&c->wans[c->nwans];long x;if(number(v[1],1,14,&x)){fclose(f);msg(err,en,"line %u invalid wan id",ln);return -1;}w->id=(int)x;
            if(n>=8){cp(w->name,sizeof w->name,v[2]);cp(w->ifname,sizeof w->ifname,v[3]);cp(w->gateway,sizeof w->gateway,v[4]);cp(w->local,sizeof w->local,v[5]);cp(w->source,sizeof w->source,v[6]);w->metric=100;w->weight=1;if(number(v[7],1,32767,&x)){fclose(f);msg(err,en,"line %u invalid metric",ln);return -1;}w->metric=(int)x;if(n>=9&&number(v[8],1,1000,&x)){fclose(f);msg(err,en,"line %u invalid weight",ln);return -1;}if(n>=9)w->weight=(int)x;}
            else{snprintf(w->name,sizeof w->name,"wan%d",w->id);cp(w->ifname,sizeof w->ifname,v[2]);cp(w->gateway,sizeof w->gateway,v[3]);cp(w->local,sizeof w->local,v[4]);cp(w->source,sizeof w->source,v[5]);w->metric=100;w->weight=1;}w->family=strchr(w->local,':')?6:4;w->table=(int)c->table_base+w->id;c->nwans++;}
        else if(!strcmp(v[0],"probe")&&n>=3){long id;int wi;if(number(v[1],1,14,&id)||(wi=find_wan(c,(int)id))<0){fclose(f);msg(err,en,"line %u invalid probe wan",ln);return -1;}if(c->wans[wi].nprobes+n-2>FL_MAX_PROBES){fclose(f);msg(err,en,"line %u too many probes",ln);return -1;}for(int i=2;i<n;i++)cp(c->wans[wi].probe[c->wans[wi].nprobes++],FL_STR,v[i]);}
        else if(!strcmp(v[0],"group")&&n>=5&&c->ngroups<FL_MAX_GROUPS){FlGroup*g=&c->groups[c->ngroups++];cp(g->name,sizeof g->name,v[1]);cp(g->mode,sizeof g->mode,v[2]);cp(g->select,sizeof g->select,v[3]);for(int i=4;i<n;i++){char *q=strchr(v[i],':'),*r=q?strchr(q+1,':'):NULL;long id=0,me=100,we=1;if(q)*q=0;if(r)*r=0;if(number(v[i],1,14,&id)|| (q&&number(q+1,1,32767,&me)) || (r&&number(r+1,1,1000,&we))){fclose(f);msg(err,en,"line %u invalid group member",ln);return -1;}if(g->count>=FL_MAX_WANS){fclose(f);msg(err,en,"line %u too many members",ln);return -1;}g->members[g->count++]=(FlMember){(int)id,(int)me,(int)we};}}
        else if((!strcmp(v[0],"rule")||!strcmp(v[0],"fallback"))&&n==7&&c->nrules<FL_MAX_RULES){FlRule*r=&c->rules[c->nrules++];long x;r->fallback=!strcmp(v[0],"fallback");r->family=0;if(strcmp(v[1],"*")&&(number(v[1],4,6,&x)||x==5)){fclose(f);msg(err,en,"line %u invalid family",ln);return -1;}if(strcmp(v[1],"*"))r->family=(int)x;cp(r->src,sizeof r->src,v[2]);cp(r->dst,sizeof r->dst,v[3]);cp(r->proto,sizeof r->proto,v[4]);r->dport=0;if(strcmp(v[5],"*")&&(number(v[5],1,65535,&x))){fclose(f);msg(err,en,"line %u invalid dport",ln);return -1;}if(strcmp(v[5],"*"))r->dport=(int)x;cp(r->group,sizeof r->group,v[6]);}
        else if(!strcmp(v[0],"service")&&n==3&&c->nservices<FL_MAX_SERVICES){FlService*s=&c->services[c->nservices++];char*e;errno=0;unsigned long id=strtoul(v[1],&e,10);if(errno||*e||!isdigit((unsigned char)*v[1])||!id||id>UINT_MAX){fclose(f);msg(err,en,"line %u invalid service",ln);return -1;}s->id=id;cp(s->group,sizeof s->group,v[2]);}
        else {fclose(f);msg(err,en,"line %u invalid directive",ln);return -1;}
    }
    if(ferror(f)){fclose(f);msg(err,en,"cannot read configuration");return -1;}
    fclose(f);
    for(size_t i=0;i<c->nwans;i++)c->wans[i].table=(int)c->table_base+c->wans[i].id;
    return fl_validate(c,err,en);
}


int fl_validate(const FlConfig *c,char *err,size_t en)
{
    if(!safe_name(c->lan_if,sizeof c->lan_if)||!address_family(c->lan[0],1)||
       (c->lan[1][0]&&(!address_family(c->lan[1],1)||
          address_family(c->lan[1],1)==address_family(c->lan[0],1)))){
        msg(err,en,"invalid LAN interface or prefix");return -1;
    }
    if(!c->nwans){msg(err,en,"at least one wan required");return -1;}
    if(!c->default_group[0]||find_group(c,c->default_group)<0){
        msg(err,en,"default group missing");return -1;
    }
    if(c->shift>28||c->mask!=(15u<<c->shift)){
        msg(err,en,"mark mask must reserve exactly four bits at the selected shift");return -1;
    }
    for(size_t i=0;i<c->nbypass;i++)if(!address_family(c->bypass[i],1)){
        msg(err,en,"invalid bypass prefix");return -1;
    }
    for(size_t i=0;i<c->nwans;i++){
        const FlWan *w=&c->wans[i];
        if(find_wan(c,w->id)!=(int)i||!safe_name(w->name,sizeof w->name)||
           !safe_name(w->ifname,sizeof w->ifname)||!strcmp(w->ifname,c->lan_if)||
           address_family(w->local,0)!=w->family||
           (strcmp(w->source,"-")&&address_family(w->source,1)!=w->family)||
           (strcmp(w->gateway,"-")&&address_family(w->gateway,0)!=w->family)){
            msg(err,en,"invalid or duplicate wan %d",w->id);return -1;
        }
        for(int k=0;k<w->nprobes;k++)if(address_family(w->probe[k],0)!=w->family){
            msg(err,en,"invalid probe for wan %d",w->id);return -1;
        }
    }
    for(size_t i=0;i<c->ngroups;i++){
        const FlGroup *g=&c->groups[i];
        if(!safe_name(g->name,sizeof g->name)||find_group(c,g->name)!=(int)i||
           (strcmp(g->mode,"balanced")&&strcmp(g->mode,"main")&&strcmp(g->mode,"block"))||
           strcmp(g->select,"random")||!g->count){
            msg(err,en,"invalid group %s (only random is supported)",g->name);return -1;
        }
        for(int a=0;a<g->count;a++){
            if(find_wan(c,g->members[a].id)<0){
                msg(err,en,"group %s unknown wan",g->name);return -1;
            }
            for(int b=0;b<a;b++)if(g->members[a].id==g->members[b].id){
                msg(err,en,"group %s duplicate wan",g->name);return -1;
            }
        }
    }
    for(size_t i=0;i<c->nrules;i++){
        const FlRule *r=&c->rules[i];
        int src=address_family(r->src,1),dst=address_family(r->dst,1);
        int family=r->family?r->family:src?src:dst;
        if(find_group(c,r->group)<0||(!src&&strcmp(r->src,"*"))||
           (!dst&&strcmp(r->dst,"*"))||(src&&src!=family)||(dst&&dst!=family)||
           (family&&family!=4&&family!=6)){
            msg(err,en,"rule references invalid group or address family");return -1;
        }
        if(strcmp(r->proto,"*")&&strcmp(r->proto,"tcp")&&strcmp(r->proto,"udp")&&
           (strcmp(r->proto,"icmp")||family==6)&&(strcmp(r->proto,"icmpv6")||family==4)){
            msg(err,en,"invalid rule protocol");return -1;
        }
        if(r->dport&&strcmp(r->proto,"tcp")&&strcmp(r->proto,"udp")){
            msg(err,en,"dport requires tcp or udp");return -1;
        }
    }
    for(size_t i=0;i<c->nservices;i++){
        if(find_group(c,c->services[i].group)<0){msg(err,en,"unknown service group");return -1;}
        for(size_t j=0;j<i;j++)if(c->services[i].id==c->services[j].id){
            msg(err,en,"duplicate service id");return -1;
        }
    }
    return 0;
}

static void emit_match(FILE*out,const FlRule*r){
    if(r->family==4)fputs("meta nfproto ipv4 ",out);else if(r->family==6)fputs("meta nfproto ipv6 ",out);
    if(strcmp(r->src,"*")){int v6=r->family==6||strchr(r->src,':');fprintf(out,"%s saddr %s ",v6?"ip6":"ip",r->src);}
    if(strcmp(r->dst,"*")){int v6=r->family==6||strchr(r->dst,':');fprintf(out,"%s daddr %s ",v6?"ip6":"ip",r->dst);}
    if(r->dport)fprintf(out,"%s dport %d ",r->proto,r->dport);
    else if(strcmp(r->proto,"*"))
        fprintf(out,"meta l4proto %s ",!strcmp(r->proto,"icmpv6")?"ipv6-icmp":r->proto);
}
static int healthy(const char *path,int id){FILE*f=fopen(path,"r");char l[64];int x=1;if(!f)return 1;while(fgets(l,sizeof l,f)){int i,h;if(sscanf(l,"%d %d",&i,&h)==2&&i==id){x=h;break;}}fclose(f);return x;}
static int active_state(void){FILE*f=fopen(STATE_FILE,"r");char l[64];int x=0;if(!f)return 0;while(fgets(l,sizeof l,f))if(!strncmp(l,"active=",7)){x=atoi(l+7);break;}fclose(f);return x;}

static int emit_leases(const FlConfig *c,FILE *out,const char *path)
{
    FILE *f=fopen(path,"r");
    if(!f)return errno==ENOENT?0:-1;
    long long now=(long long)time(NULL);
    int used[2][2]={{0}};
    for(int family=4;family<=6;family+=2){
        const char *ip=family==4?"ip":"ip6";
        for(int p=0;p<2;p++){
            const char *protocol=p?"udp":"tcp";
            int *count=&used[family==6][p];
            rewind(f);
            char line[512],a[FL_STR],b[FL_STR],proto[8];
            long long ts;
            unsigned port,ttl;
            unsigned long id;
            while(fgets(line,sizeof line,f)){
                if(sscanf(line,"%63s %63s %7s %u %lu %u %lld",a,b,proto,&port,&id,&ttl,&ts)!=7||
                   strcmp(protocol,proto)||port<1||port>65535||ttl<1||ttl>120||
                   ts<0||ts>now||now-ts>=(long long)ttl||
                   address_family(a,0)!=family||address_family(b,0)!=family)continue;
                size_t i=0;
                while(i<c->nservices&&c->services[i].id!=id)i++;
                if(i==c->nservices)continue;
                if(!(*count)++)
                    fprintf(out,"add rule inet flowloom prerouting %s saddr . %s daddr . %s dport vmap { ",ip,ip,protocol);
                else fputs(", ",out);
                fprintf(out,"%s . %s . %u : goto g_%s",a,b,port,c->services[i].group);
            }
            if(ferror(f)){fclose(f);return -1;}
            if(*count)fputs(" }\n",out);
        }
    }
    fclose(f);
    return 0;
}

static int emit_nft(const FlConfig*c,FILE*out,const char *health_path,const char *learn_path){
    fprintf(out,"create table inet flowloom\nadd chain inet flowloom owner_%08X\n",topology_hash(c));
    fprintf(out,"add chain inet flowloom prerouting { type filter hook prerouting priority -150; policy accept; }\n");
    fprintf(out,"add rule inet flowloom prerouting iifname != \"%s\" return\n",c->lan_if);
    fputs("add rule inet flowloom prerouting ct direction reply return\n",out);
    for(int family=4;family<=6;family+=2){
        const char *prefix=NULL;
        for(int k=0;k<2;k++)if(address_family(c->lan[k],1)==family)prefix=c->lan[k];
        if(prefix)
            fprintf(out,"add rule inet flowloom prerouting %s saddr != %s return\n",
                    family==4?"ip":"ip6",prefix);
        else fprintf(out,"add rule inet flowloom prerouting meta nfproto ipv%d return\n",family);
    }
    for(size_t i=0;i<c->nbypass;i++)
        fprintf(out,"add rule inet flowloom prerouting %s daddr %s return\n",
                strchr(c->bypass[i],':')?"ip6":"ip",c->bypass[i]);
    /* nft 1.0.x cannot OR two registers. Restore only our four reserved bits
       using a per-WAN constant. Never mark the WAN-to-LAN reply path. */
    for(size_t i=0;i<c->nwans;i++){
        unsigned value=markval(c,c->wans[i].id);
        fprintf(out,"add rule inet flowloom prerouting ct mark & 0x%X == 0x%X meta mark set meta mark & 0x%X | 0x%X return\n",
                c->mask,value,markclear(c),value);
        fprintf(out,"add chain inet flowloom set_%d\n",c->wans[i].id);
        fprintf(out,"add rule inet flowloom set_%d ct mark set ct mark & 0x%X | 0x%X meta mark set meta mark & 0x%X | 0x%X return\n",
                c->wans[i].id,markclear(c),value,markclear(c),value);
    }
    int health[FL_MAX_WANS];
    for(size_t i=0;i<c->nwans;i++)health[i]=healthy(health_path,c->wans[i].id);
    for(size_t g=0;g<c->ngroups;g++){
        const FlGroup*gr=&c->groups[g];
        fprintf(out,"add chain inet flowloom g_%s\n",gr->name);
        if(!strcmp(gr->mode,"block")){
            fprintf(out,"add rule inet flowloom g_%s drop\n",gr->name);
            continue;
        }
        for(int family=4;family<=6;family+=2){
            int min=INT_MAX,total=0,first=-1;
            for(int i=0;i<gr->count;i++){
                const FlMember*m=&gr->members[i];
                int wi=find_wan(c,m->id);
                if(c->wans[wi].family!=family||!health[wi])continue;
                if(m->metric<min){min=m->metric;total=0;first=i;}
                if(m->metric==min)total+=m->weight;
            }
            if(first<0)continue;
            fprintf(out,"add rule inet flowloom g_%s meta nfproto ipv%d ",gr->name,family);
            if(!strcmp(gr->mode,"main")||total==gr->members[first].weight){
                fprintf(out,"jump set_%d\n",gr->members[first].id);
                continue;
            }
            fprintf(out,"numgen random mod %d vmap { ",total);
            int start=0;
            for(int i=0;i<gr->count;i++){
                const FlMember*m=&gr->members[i];
                int wi=find_wan(c,m->id);
                if(!health[wi]||c->wans[wi].family!=family||m->metric!=min)continue;
                if(start)fputs(", ",out);
                fprintf(out,"%d",start);
                start+=m->weight;
                if(m->weight>1)fprintf(out,"-%d",start-1);
                fprintf(out," : jump set_%d",m->id);
            }
            fputs(" }\n",out);
        }
    }

    fputs("add rule inet flowloom prerouting ct state != new return\n",out);
    fprintf(out,"add rule inet flowloom prerouting ct mark & 0x%X != 0 return\n",c->mask);
    for(int pass=0;pass<2;pass++){
        if(pass&&emit_leases(c,out,learn_path))return -1;
        for(size_t r=0;r<c->nrules;r++){
            const FlRule *x=&c->rules[r];
            if(pass!=x->fallback)continue;
            fputs("add rule inet flowloom prerouting ",out);
            emit_match(out,x);
            fprintf(out,"goto g_%s\n",x->group);
        }
    }
    fprintf(out,"add rule inet flowloom prerouting goto g_%s\n",c->default_group);
    return ferror(out)?-1:0;
}

int fl_emit_nft(const FlConfig*c,FILE*out)
{
    return emit_nft(c,out,HEALTH_FILE,LEARN_FILE);
}

enum Op { DEFAULT_ROUTE=1, PREFIX_ROUTE=2, MARK_RULE=4 };
#define PROTOCOL_ID "196"
#define TOPO_FILE RUNDIR "/topology"
#define BATCH RUNDIR "/candidate.nft"
#define LEARN_TMP RUNDIR "/learn.new"
#define HEALTH_TMP RUNDIR "/health.new"
#define STATE_TMP RUNDIR "/state.new"

static int has_prefix(const FlWan *w)
{
    return strcmp(w->source,"-") && strcmp(w->source,"0.0.0.0/0") &&
           strcmp(w->source,"::/0");
}

typedef struct {
    char table[16], priority[16], mark[40];
    char *args[22];
} IpCommand;

/* One format for dry runs, real adds and exact deletes. */
static void ip_command(IpCommand *cmd,const FlConfig *c,const FlWan *w,
                       enum Op op,const char *action)
{
    int n=0;
    char **a=cmd->args;
    snprintf(cmd->table,sizeof cmd->table,"%d",w->table);
    snprintf(cmd->priority,sizeof cmd->priority,"%u",c->rule_base+(unsigned)w->id);
    snprintf(cmd->mark,sizeof cmd->mark,"0x%X/0x%X",markval(c,w->id),c->mask);
    a[n++]="ip";
    a[n++]=w->family==6?"-6":"-4";
    a[n++]=op==MARK_RULE?"rule":"route";
    a[n++]=(char *)action;
    if(op==MARK_RULE){
        a[n++]="fwmark"; a[n++]=cmd->mark;
        a[n++]="priority"; a[n++]=cmd->priority;
        a[n++]="protocol"; a[n++]=PROTOCOL_ID;
    }else{
        int gateway=op==DEFAULT_ROUTE && strcmp(w->gateway,"-");
        a[n++]=op==DEFAULT_ROUTE?"default":(char *)w->source;
        if(gateway){a[n++]="via";a[n++]=(char *)w->gateway;}
        a[n++]="dev"; a[n++]=(char *)w->ifname;
        if(gateway)a[n++]="onlink";
        a[n++]="proto"; a[n++]=PROTOCOL_ID;
    }
    a[n++]="table"; a[n++]=cmd->table;
    a[n]=NULL;
}

int fl_emit_ip(const FlConfig *c,FILE *out)
{
    for(size_t i=0;i<c->nwans;i++){
        const FlWan *w=&c->wans[i];
        for(int op=DEFAULT_ROUTE;op<=MARK_RULE;op<<=1){
            if(op==PREFIX_ROUTE&&!has_prefix(w))continue;
            IpCommand cmd;
            ip_command(&cmd,c,w,(enum Op)op,"add");
            for(int j=0;cmd.args[j];j++)
                fprintf(out,"%s%s",j?" ":"",cmd.args[j]);
            fputc('\n',out);
        }
    }
    return ferror(out)?-1:0;
}

#ifndef _WIN32
typedef struct {
    unsigned ops[FL_MAX_WANS];
    int nft,active;
    uint32_t hash;
    long long since;
} Journal;

static int lock_runtime(char *err,size_t en)
{
    struct stat st;
    if((mkdir(RUNDIR,0700)<0&&errno!=EEXIST)||
       lstat(RUNDIR,&st)<0||!S_ISDIR(st.st_mode)||st.st_uid!=geteuid()||
       (st.st_mode & 0022) || chmod(RUNDIR,0700)<0){
        msg(err,en,"unsafe or inaccessible runtime directory");
        return -1;
    }
    int fd=open(RUNDIR "/lock",O_CREAT|O_RDWR|O_NOFOLLOW|O_CLOEXEC,0600);
    if(fd<0||fstat(fd,&st)<0||!S_ISREG(st.st_mode)||st.st_uid!=geteuid()||
       st.st_nlink!=1||flock(fd,LOCK_EX|LOCK_NB)<0){
        if(fd>=0)close(fd);
        msg(err,en,"policy lock unavailable or another operation in progress");
        return -1;
    }
    const char *files[]={STATE_FILE,TOPO_FILE,HEALTH_FILE,LEARN_FILE};
    for(size_t i=0;i<sizeof files/sizeof files[0];i++){
        if(lstat(files[i],&st)<0){
            if(errno==ENOENT)continue;
        }else if(S_ISREG(st.st_mode)&&st.st_uid==geteuid()&&st.st_nlink==1)continue;
        msg(err,en,"unsafe runtime file %s",files[i]);
        close(fd);
        return -1;
    }
    return fd;
}

static FILE *open_new(const char *path)
{
    if(unlink(path)<0&&errno!=ENOENT)return NULL;
    int fd=open(path,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,0600);
    if(fd<0)return NULL;
    FILE *f=fdopen(fd,"w");
    if(!f)close(fd);
    return f;
}

static int close_new(FILE *f)
{
    int bad=ferror(f);
    return fclose(f)||bad?-1:0;
}

/* Preserve the complete applied configuration. A newly published inode is
   also the generation token for probes, including an identical reload. */
static int stage_config(const FlConfig *c)
{
    FILE *f=open_new(TOPO_FILE ".new");
    if(!f)return -1;
    fprintf(f,"lan %s %s %s\nreserves %u %u %u\nmark 0 0x%X\n",
            c->lan_if,c->lan[0],c->lan[1],c->shift,c->table_base,c->rule_base,c->mask);
    for(size_t i=0;i<c->nbypass;i++)fprintf(f,"bypass %s\n",c->bypass[i]);
    for(size_t i=0;i<c->nwans;i++){
        const FlWan *w=&c->wans[i];
        fprintf(f,"wan %d %s %s %s %s %s %d %d\n",w->id,w->name,w->ifname,
                w->gateway,w->local,w->source,w->metric,w->weight);
        if(w->nprobes){
            fprintf(f,"probe %d",w->id);
            for(int k=0;k<w->nprobes;k++)fprintf(f," %s",w->probe[k]);
            fputc('\n',f);
        }
    }
    for(size_t i=0;i<c->ngroups;i++){
        const FlGroup *g=&c->groups[i];
        fprintf(f,"group %s %s %s",g->name,g->mode,g->select);
        for(int k=0;k<g->count;k++){
            const FlMember *m=&g->members[k];
            fprintf(f," %d:%d:%d",m->id,m->metric,m->weight);
        }
        fputc('\n',f);
    }
    for(size_t i=0;i<c->nrules;i++){
        const FlRule *r=&c->rules[i];
        fprintf(f,"%s %s %s %s %s ",r->fallback?"fallback":"rule",
                !r->family?"*":r->family==4?"4":"6",r->src,r->dst,r->proto);
        if(r->dport)fprintf(f,"%d",r->dport);
        else fputc('*',f);
        fprintf(f," %s\n",r->group);
    }
    for(size_t i=0;i<c->nservices;i++)
        fprintf(f,"service %lu %s\n",c->services[i].id,c->services[i].group);
    fprintf(f,"default %s\n",c->default_group);
    return close_new(f);
}

static int write_journal(const Journal *j)
{
    FILE *f=open_new(STATE_TMP);
    if(!f)return -1;
    fprintf(f,"active=%d\ntime=%lld\ntopology_hash=%08X\nnft=%d\nops=",
            j->active,j->since,j->hash,j->nft);
    for(size_t i=0;i<FL_MAX_WANS;i++)fprintf(f,"%u",j->ops[i]);
    fputc('\n',f);
    return close_new(f)||rename(STATE_TMP,STATE_FILE)?-1:0;
}

/* Three states: absent, valid (which may require recovery), or unreadable. */
static int read_journal(Journal *j)
{
    memset(j,0,sizeof *j);
    FILE *f=fopen(STATE_FILE,"r");
    if(!f)return errno==ENOENT?0:-1;
    char ops[FL_MAX_WANS+1]={0};
    unsigned hash;
    int n=fscanf(f,"active=%1d\ntime=%lld\ntopology_hash=%8x\nnft=%1d\nops=%14[0-7]",
                 &j->active,&j->since,&hash,&j->nft,ops);
    int bad=n!=5||strlen(ops)!=FL_MAX_WANS||j->active>1||j->nft>1||
            fgetc(f)!='\n'||fgetc(f)!=EOF||ferror(f);
    fclose(f);
    if(bad)return -1;
    j->hash=(uint32_t)hash;
    for(size_t i=0;i<FL_MAX_WANS;i++)j->ops[i]=(unsigned)(ops[i]-'0');
    return 1;
}

static int same_topology(const FlConfig *c,const FlConfig *saved)
{
    if(c->nwans!=saved->nwans||c->shift!=saved->shift||c->mask!=saved->mask||
       c->table_base!=saved->table_base||c->rule_base!=saved->rule_base||
       strcmp(c->lan_if,saved->lan_if)||strcmp(c->lan[0],saved->lan[0])||
       strcmp(c->lan[1],saved->lan[1]))return 0;
    for(size_t i=0;i<c->nwans;i++){
        const FlWan *w=&c->wans[i],*v=&saved->wans[i];
        if(w->id!=v->id||w->table!=v->table||w->family!=v->family||
           strcmp(w->ifname,v->ifname)||strcmp(w->gateway,v->gateway)||
           strcmp(w->local,v->local)||strcmp(w->source,v->source))return 0;
    }
    return 1;
}

/* Called only after same_topology. Compare parsed fields, without depending
   on struct padding, spelling of numeric values, comments or whitespace. */
static int same_policy(const FlConfig *c,const FlConfig *saved)
{
    if(c->nbypass!=saved->nbypass||c->ngroups!=saved->ngroups||
       c->nrules!=saved->nrules||c->nservices!=saved->nservices||
       strcmp(c->default_group,saved->default_group))return 0;
    for(size_t i=0;i<c->nbypass;i++)
        if(strcmp(c->bypass[i],saved->bypass[i]))return 0;
    for(size_t i=0;i<c->nwans;i++){
        const FlWan *a=&c->wans[i],*b=&saved->wans[i];
        if(strcmp(a->name,b->name)||a->metric!=b->metric||
           a->weight!=b->weight||a->nprobes!=b->nprobes)return 0;
        for(int k=0;k<a->nprobes;k++)
            if(strcmp(a->probe[k],b->probe[k]))return 0;
    }
    for(size_t i=0;i<c->ngroups;i++){
        const FlGroup *a=&c->groups[i],*b=&saved->groups[i];
        if(strcmp(a->name,b->name)||strcmp(a->mode,b->mode)||
           strcmp(a->select,b->select)||a->count!=b->count)return 0;
        for(int k=0;k<a->count;k++){
            const FlMember *m=&a->members[k],*n=&b->members[k];
            if(m->id!=n->id||m->metric!=n->metric||m->weight!=n->weight)return 0;
        }
    }
    for(size_t i=0;i<c->nrules;i++){
        const FlRule *a=&c->rules[i],*b=&saved->rules[i];
        if(a->family!=b->family||a->fallback!=b->fallback||a->dport!=b->dport||
           strcmp(a->src,b->src)||strcmp(a->dst,b->dst)||
           strcmp(a->proto,b->proto)||strcmp(a->group,b->group))return 0;
    }
    for(size_t i=0;i<c->nservices;i++)
        if(c->services[i].id!=saved->services[i].id||
           strcmp(c->services[i].group,saved->services[i].group))return 0;
    return 1;
}

static int load_existing(const FlConfig *c,FlConfig *saved,Journal *j,char *err,size_t en)
{
    int rc=read_journal(j);
    if(rc<0){msg(err,en,"unreadable policy journal");return -1;}
    if(!rc)return 0;
    if(fl_load(TOPO_FILE,saved,err,en))return -1;
    if(j->hash!=topology_hash(saved)||(c&&!same_topology(c,saved))){
        msg(err,en,"routing topology differs from active state; stop with saved topology first");
        return -1;
    }
    return 1;
}

static int wait_command(pid_t child)
{
    int status;
    while(waitpid(child,&status,0)<0)if(errno!=EINTR)return -1;
    return WIFEXITED(status)?WEXITSTATUS(status):-1;
}

static int run_command(const char *stage,char *const args[])
{
    pid_t child=fork();
    if(child==0){execvp(args[0],args);_exit(127);}
    int rc=child<0?-1:wait_command(child);
    if(rc&&stage){
        fprintf(stderr,"flowloom-policy: %s failed (exit %d)",stage,rc);
        for(size_t i=0;args[i];i++)fprintf(stderr," %s",args[i]);
        fputc('\n',stderr);
    }
    return rc;
}

static int nft_run(int check)
{
    char *validate[]={"nft","-c","-f",BATCH,NULL};
    char *commit[]={"nft","-f",BATCH,NULL};
    return run_command(check?"nft validation":"nft commit",check?validate:commit);
}

/* A failed listing must never be mistaken for an absent object. Drain the
   pipe so a large unrelated routing table cannot block the child. */
static int contains_line(char *const args[],const char *needle)
{
    int fds[2];
    if(pipe(fds))return -1;
    pid_t child=fork();
    if(child==0){
        close(fds[0]);
        if(dup2(fds[1],STDOUT_FILENO)<0)_exit(126);
        close(fds[1]);
        execvp(args[0],args);
        _exit(127);
    }
    close(fds[1]);
    if(child<0){close(fds[0]);return -1;}
    FILE *in=fdopen(fds[0],"r");
    if(!in){close(fds[0]);(void)wait_command(child);return -1;}
    int found=0;
    char line[1024];
    while(fgets(line,sizeof line,in)){
        size_t n=strlen(line);
        if(n&&line[n-1]=='\n')line[--n]=0;
        if(!needle||!strcmp(line,needle))found=1;
        if(needle){
            char *p=strstr(line,needle);
            if(p&&(p==line||isspace((unsigned char)p[-1]))&&
               (!p[strlen(needle)]||isspace((unsigned char)p[strlen(needle)])))found=1;
        }
    }
    int bad=ferror(in);
    fclose(in);
    int rc=wait_command(child);
    if(rc||bad){
        fprintf(stderr,"flowloom-policy: listing failed (exit %d) %s\n",rc,args[0]);
        return -1;
    }
    return found;
}

static int ip_present(const IpCommand *cmd,const FlWan *w,enum Op op,int owned)
{
    char *family=cmd->args[1];
    if(op==MARK_RULE){
        char *args[]={"ip",family,"-N","rule","show","priority",(char *)cmd->priority,
                      "fwmark",(char *)cmd->mark,"table",(char *)cmd->table,NULL};
        if(!owned)args[9]=NULL;
        return contains_line(args,owned?"proto " PROTOCOL_ID:NULL);
    }
    char table[32];
    snprintf(table,sizeof table,"table %s",cmd->table);
    char *dst=op==DEFAULT_ROUTE?(w->family==6?"::/0":"0.0.0.0/0"):(char *)w->source;
    char *args[]={"ip",family,"-N","route","show","table","all","exact",dst,
                  "proto",PROTOCOL_ID,NULL};
    if(!owned)args[9]=NULL;
    return contains_line(args,table);
}

/* Keep progress at operation granularity. A partially installed WAN never
   grants permission to remove any object whose add did not succeed. */
static int install_routes(const FlConfig *c,Journal *j,char *err,size_t en)
{
    for(size_t i=0;i<c->nwans;i++){
        const FlWan *w=&c->wans[i];
        for(int op=DEFAULT_ROUTE;op<=MARK_RULE;op<<=1){
            if(op==PREFIX_ROUTE&&!has_prefix(w))continue;
            IpCommand cmd;
            ip_command(&cmd,c,w,(enum Op)op,"add");
            int present=ip_present(&cmd,w,(enum Op)op,0);
            const char *stage=op==MARK_RULE?"add fwmark rule":op==DEFAULT_ROUTE?"add default":"add prefix";
            if(present||run_command(stage,cmd.args)){
                msg(err,en,"WAN %d %s: %s",w->id,stage,
                    present<0?"inspection failed":present?"already in use":"ip command failed");
                return -1;
            }
            j->ops[i]|=(unsigned)op;
            if(write_journal(j)){msg(err,en,"cannot journal installed routes");return -1;}
        }
    }
    return 0;
}

static int remove_owned(const FlConfig *c,Journal *j)
{
    if(j->nft){
        char *tables[]={"nft","list","tables",NULL};
        int exists=contains_line(tables,"table inet flowloom");
        if(exists<0)return -1;
        if(exists){
            FILE *f=open_new(BATCH);
            if(!f)return -1;
            fprintf(f,"delete chain inet flowloom owner_%08X\ndelete table inet flowloom\n",j->hash);
            if(close_new(f)||nft_run(0)){unlink(BATCH);return -1;}
            unlink(BATCH);
        }
        j->nft=0;
    }
    j->active=0;
    int failed=0;
    for(size_t i=c->nwans;i-->0;){
        const FlWan *w=&c->wans[i];
        for(int op=MARK_RULE;op;op>>=1){
            if(!(j->ops[i]&(unsigned)op))continue;
            IpCommand cmd;
            ip_command(&cmd,c,w,(enum Op)op,"del");
            if(run_command("remove route or rule",cmd.args)&&
               ip_present(&cmd,w,(enum Op)op,1)!=0){
                failed=1;
                continue;
            }
            j->ops[i]&=~(unsigned)op;
        }
    }
    if(failed){(void)write_journal(j);return -1;}
    if(unlink(STATE_FILE)&&errno!=ENOENT)return -1;
    unlink(TOPO_FILE);
    unlink(LEARN_FILE);
    unlink(HEALTH_FILE);
    return 0;
}

static int write_batch(const FlConfig *c,int reload,const char *health,const char *learn)
{
    FILE *f=open_new(BATCH);
    if(!f)return -1;
    /* The marker check, delete and install share one kernel transaction. */
    if(reload)fprintf(f,"delete chain inet flowloom owner_%08X\ndelete table inet flowloom\n",topology_hash(c));
    int rc=emit_nft(c,f,health,learn);
    return close_new(f)||rc?-1:0;
}

static int apply_locked(const FlConfig *c,const FlConfig *saved,Journal *j,
                        int reload,char *err,size_t en)
{
    if(write_batch(c,reload,HEALTH_FILE,LEARN_FILE)||nft_run(1)){
        msg(err,en,"nft validation failed");return -1;
    }
    if(stage_config(c)){msg(err,en,"cannot prepare active policy");return -1;}
    if(reload){
        if(nft_run(0)){msg(err,en,"nft refresh failed; old table retained");return -1;}
        if(rename(TOPO_FILE ".new",TOPO_FILE)){
            if(write_batch(saved,1,HEALTH_FILE,LEARN_FILE)||nft_run(0))
                msg(err,en,"configuration publication and policy rollback failed");
            else msg(err,en,"cannot publish active policy; previous table restored");
            return -1;
        }
        return 0;
    }
    j->hash=topology_hash(c);
    j->since=(long long)time(NULL);
    if(rename(TOPO_FILE ".new",TOPO_FILE)||write_journal(j)){
        msg(err,en,"cannot prepare policy journal");return -1;
    }
    if(install_routes(c,j,err,en))goto rollback;
    if(nft_run(0)){msg(err,en,"nft apply failed");goto rollback;}
    j->active=1;
    j->nft=1;
    if(!write_journal(j))return 0;
    msg(err,en,"cannot commit policy journal");
rollback:
    if(remove_owned(c,j)){
        (void)write_journal(j);
        msg(err,en,"rollback incomplete; run stop to retry cleanup");
    }
    return -1;
}

static int probe(const FlWan *w,const char *dst)
{
    char *args[]={"ping","-I",(char *)w->ifname,"-c","1","-W","1",(char *)dst,NULL};
    return run_command(NULL,args)==0;
}

/* One open descriptor pins the applied inode across reloads and same-second
   stop/apply cycles. Its advisory lock permits one probe pass per generation.
   No shared temporary file is read or written while the runtime lock is free. */
static int current_generation(int fd)
{
    struct stat pinned,active;
    return !fstat(fd,&pinned)&&!lstat(TOPO_FILE,&active)&&
           active.st_dev==pinned.st_dev&&active.st_ino==pinned.st_ino;
}

static int collect_health(const FlConfig *c,int fd,int result[FL_MAX_WANS])
{
    for(size_t i=0;i<c->nwans;i++){
        const FlWan *w=&c->wans[i];
        int ok=!w->nprobes;
        for(int k=0;k<w->nprobes&&!ok;k++){
            if(!current_generation(fd))return 0;
            ok=probe(w,w->probe[k]);
        }
        result[i]=ok;
    }
    return 1;
}

static int stage_health(const FlConfig *c,const int result[FL_MAX_WANS])
{
    int changed=0;
    FILE *f=open_new(HEALTH_TMP);
    if(!f)return -1;
    for(size_t i=0;i<c->nwans;i++){
        int id=c->wans[i].id;
        if(result[i]!=healthy(HEALTH_FILE,id))changed=1;
        fprintf(f,"%d %d\n",id,result[i]);
    }
    return close_new(f)?-1:changed;
}

/* Compare only effective rule keys. TTL and observation time are stored for
   expiry but never affect the installed match or the chosen group. */
static int next_key(FILE *f,char *key,size_t size)
{
    if(!f)return 0;
    char line[512],a[FL_STR],b[FL_STR],proto[8],svc[64];
    unsigned port;
    if(!fgets(line,sizeof line,f))return ferror(f)?-1:0;
    if(sscanf(line,"%63s %63s %7s %u %63s",a,b,proto,&port,svc)!=5)return -1;
    snprintf(key,size,"%s %s %s %u %s",a,b,proto,port,svc);
    return 1;
}

static int different_keys(void)
{
    FILE *old=fopen(LEARN_FILE,"r");
    if(!old&&errno!=ENOENT)return -1;
    FILE *next=fopen(LEARN_TMP,"r");
    int changed=-1;
    if(next){
        for(;;){
            char a[256],b[256];
            int na=next_key(old,a,sizeof a),nb=next_key(next,b,sizeof b);
            if(na<0||nb<0)break;
            if(na!=nb){changed=1;break;}
            if(!na){changed=0;break;}
            if(strcmp(a,b)){changed=1;break;}
        }
        fclose(next);
    }
    if(old)fclose(old);
    return changed;
}

static int stage_learn(const FlConfig *c,FILE *in)
{
    struct stat st;
    if(fstat(fileno(in),&st)<0)return -1;
    FILE *out=open_new(LEARN_TMP);
    if(!out)return -1;
    long long now=(long long)time(NULL);
    long long age=S_ISREG(st.st_mode)?now-(long long)st.st_mtime:0;
    char line[512],*v[7];
    size_t count=0;
    while(age>=0&&age<=5&&fgets(line,sizeof line,in)){
        long port,ttl;
        unsigned long id;
        char *end;
        if(!strchr(line,'\n')&&!feof(in)){
            int ch;
            while((ch=fgetc(in))!=EOF&&ch!='\n'){}
            continue;
        }
        if(toks(line,v,7)!=6)continue;
        if(!address_family(v[0],0)||address_family(v[0],0)!=address_family(v[1],0)||
           (strcmp(v[2],"tcp")&&strcmp(v[2],"udp"))||
           number(v[3],1,65535,&port)||number(v[5],1,120,&ttl))continue;
        if(ttl<=age)continue;
        ttl-=(long)age;
        errno=0;
        id=strtoul(v[4],&end,10);
        if(errno||!isdigit((unsigned char)v[4][0])||*end||!id||id>UINT_MAX)continue;
        size_t i=0;
        while(i<c->nservices&&c->services[i].id!=id)i++;
        if(i==c->nservices)continue;
        if(++count>FL_MAX_LEASES){fclose(out);return -1;}
        fprintf(out,"%s %s %s %ld %lu %ld %lld\n",v[0],v[1],v[2],port,id,ttl,now);
    }
    if(close_new(out)||ferror(in))return -1;
    return different_keys();
}

static int stage_expiry(void)
{
    FILE *in=fopen(LEARN_FILE,"r");
    if(!in)return errno==ENOENT?0:-1;
    FILE *out=open_new(LEARN_TMP);
    if(!out){fclose(in);return -1;}
    char line[512];
    long long now=(long long)time(NULL),ts;
    unsigned ttl;
    int expired=0;
    while(fgets(line,sizeof line,in)){
        if(sscanf(line,"%*s %*s %*s %*s %*s %u %lld",&ttl,&ts)!=2||
           ts<0||ts>now||now-ts>=(long long)ttl)expired=1;
        else fputs(line,out);
    }
    int bad=ferror(in);
    fclose(in);
    return close_new(out)||bad?-1:expired;
}

static int update_locked(const FlConfig *c,FILE *in,const int result[FL_MAX_WANS],
                         char *err,size_t en)
{
    int health=in?0:stage_health(c,result);
    int learn=in?stage_learn(c,in):stage_expiry();
    if(health<0||learn<0){
        msg(err,en,"cannot prepare health or learning snapshot");return -1;
    }
    if(health||learn){
        if(write_batch(c,1,health?HEALTH_TMP:HEALTH_FILE,learn?LEARN_TMP:LEARN_FILE)||
           nft_run(0)){
            msg(err,en,"policy refresh failed; previous snapshot retained");return -1;
        }
    }
    /* Both snapshots live in the same private tmpfs directory. Rebuild from
       the retained files if publication fails after the nft transaction. */
    if((health&&rename(HEALTH_TMP,HEALTH_FILE))||
       ((learn||in)&&rename(LEARN_TMP,LEARN_FILE))){
        if((health||learn)&&(write_batch(c,1,HEALTH_FILE,LEARN_FILE)||nft_run(0)))
            msg(err,en,"snapshot publication and policy rollback failed");
        else msg(err,en,"cannot publish updated snapshot");
        return -1;
    }
    return 0;
}

enum Action { APPLY, RELOAD, STOP, TICK, LEARN };
static int policy_operation(enum Action action,const FlConfig *c,FILE *in,char *err,size_t en)
{
    int lock=lock_runtime(err,en);
    if(lock<0)return -1;
    Journal j;
    FlConfig *saved=calloc(1,sizeof *saved);
    int rc=-1,generation=-1;
    if(!saved){msg(err,en,"out of memory");goto done;}
    int exists=load_existing(c,saved,&j,err,en);
    if(exists<0)goto done;
    if(action==STOP){
        rc=exists?remove_owned(saved,&j):0;
        if(rc)msg(err,en,"cleanup failed; recovery state retained");
    }else if(exists&&!j.active){
        msg(err,en,"incomplete previous operation; run stop to recover");
    }else if(action!=APPLY&&!exists){
        msg(err,en,"policy inactive; apply first");
    }else if(action==APPLY||action==RELOAD){
        rc=apply_locked(c,saved,&j,exists,err,en);
    }else if(!same_policy(c,saved)){
        msg(err,en,"active policy differs; reload before update");
    }else if(action==LEARN){
        rc=update_locked(c,in,NULL,err,en);
    }else{
        int result[FL_MAX_WANS];
        generation=open(TOPO_FILE,O_RDONLY|O_NOFOLLOW|O_CLOEXEC);
        if(generation<0||flock(generation,LOCK_EX|LOCK_NB)<0){
            msg(err,en,"policy probe lock unavailable or another tick in progress");
            goto done;
        }
        close(lock);
        lock=-1;
        if(!collect_health(c,generation,result)){
            rc=0;
            goto done;
        }
        lock=lock_runtime(err,en);
        if(lock<0)goto done;
        if(!current_generation(generation)){
            rc=0; /* Discard a stale pass, including after an identical reload. */
            goto done;
        }
        exists=load_existing(c,saved,&j,err,en);
        if(exists<0)goto done;
        if(!exists||!j.active||!same_policy(c,saved)){
            rc=0;
            goto done;
        }
        rc=update_locked(c,NULL,result,err,en);
    }
done:
    if(generation>=0)close(generation);
    free(saved);
    if(lock>=0){
        unlink(BATCH);
        unlink(STATE_TMP);
        unlink(HEALTH_TMP);
        unlink(LEARN_TMP);
        unlink(TOPO_FILE ".new");
        close(lock);
    }
    return rc;
}
#endif

int fl_apply(const FlConfig *c,int reload,char *err,size_t en)
{
#ifdef _WIN32
    (void)c;(void)reload;msg(err,en,"apply unsupported on Windows build");return -1;
#else
    return policy_operation(reload?RELOAD:APPLY,c,NULL,err,en);
#endif
}

int fl_stop_config(const FlConfig *c,char *err,size_t en)
{
#ifdef _WIN32
    (void)c;msg(err,en,"stop unsupported on Windows build");return -1;
#else
    return policy_operation(STOP,c,NULL,err,en);
#endif
}

int fl_stop(char *err,size_t en){return fl_stop_config(NULL,err,en);}

int fl_tick(const FlConfig *c,char *err,size_t en)
{
#ifdef _WIN32
    (void)c;msg(err,en,"tick unsupported on Windows build");return -1;
#else
    return policy_operation(TICK,c,NULL,err,en);
#endif
}

int fl_learn(const FlConfig *c,FILE *in,char *err,size_t en)
{
#ifdef _WIN32
    (void)c;(void)in;msg(err,en,"learn unsupported on Windows build");return -1;
#else
    return policy_operation(LEARN,c,in,err,en);
#endif
}
static unsigned long long stat_if(const char*dev,const char*name){char p[PATH_MAX],b[64];snprintf(p,sizeof p,"/sys/class/net/%s/statistics/%s",dev,name);FILE*f=fopen(p,"r");if(!f)return 0;unsigned long long x=0;if(fgets(b,sizeof b,f))x=strtoull(b,NULL,10);fclose(f);return x;}
int fl_status(const FlConfig*c,FILE*out){int active=active_state();long long tm=0;FILE*f=fopen(STATE_FILE,"r");char l[128];if(f){while(fgets(l,sizeof l,f)){if(!strncmp(l,"time=",5))tm=atoll(l+5);}fclose(f);}long long age=tm?(long long)time(NULL)-tm:-1;fprintf(out,"{\"active\":%s,\"age_s\":",active?"true":"false");if(age<0)fputs("null",out);else fprintf(out,"%lld",age);fputs(",\"lines\":[",out);for(size_t i=0;i<c->nwans;i++){if(i)fputc(',',out);fprintf(out,"{\"id\":%d,\"dev\":\"%s\",\"family\":%d,\"health\":\"%s\",\"tx_bytes\":\"%llu\",\"rx_bytes\":\"%llu\"}",c->wans[i].id,c->wans[i].ifname,c->wans[i].family,healthy(HEALTH_FILE,c->wans[i].id)?"up":"down",stat_if(c->wans[i].ifname,"tx_bytes"),stat_if(c->wans[i].ifname,"rx_bytes"));}fputs("]}\n",out);return 0;}
