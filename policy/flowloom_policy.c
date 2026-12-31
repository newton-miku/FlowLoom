/* SPDX-License-Identifier: GPL-2.0-only */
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
static int safe_atom(const char*s,size_t max){size_t n;if(!s||(n=strlen(s))==0||n>=max)return 0;for(;*s;s++)if(!(isalnum((unsigned char)*s)||strchr(".:/_-",*s)))return 0;return 1;}
static int safe_match(const char*s,size_t max){return (!strcmp(s,"*")||safe_atom(s,max));}
static int find_wan(const FlConfig*c,int id){for(size_t i=0;i<c->nwans;i++)if(c->wans[i].id==id)return (int)i;return -1;}
static int find_group(const FlConfig*c,const char*n){for(size_t i=0;i<c->ngroups;i++)if(!strcmp(c->groups[i].name,n))return (int)i;return -1;}
static unsigned markval(const FlConfig*c,int id){return ((unsigned)id<<c->shift)&c->mask;}
static unsigned markclear(const FlConfig*c){return ~c->mask;}
#ifndef _WIN32
static uint32_t topology_hash(const FlConfig*c){
    uint32_t h=2166136261u;
    #define HASH_BYTE(x) do{h^=(uint32_t)(unsigned char)(x);h*=16777619u;}while(0)
    #define HASH_TEXT(x) do{const char*_s=(x);while(*_s)HASH_BYTE(*_s++);HASH_BYTE(0);}while(0)
    #define HASH_U32(x) do{uint32_t _v=(uint32_t)(x);for(int _i=0;_i<4;_i++)HASH_BYTE((_v>>(_i*8))&0xffu);}while(0)
    HASH_U32(c->shift);HASH_U32(c->mask);HASH_U32(c->table_base);HASH_U32(c->rule_base);HASH_U32(c->nwans);
    for(size_t i=0;i<c->nwans;i++){const FlWan*w=&c->wans[i];HASH_U32(w->id);HASH_U32(w->family);HASH_U32(w->table);HASH_TEXT(w->ifname);HASH_TEXT(w->gateway);HASH_TEXT(w->local);HASH_TEXT(w->source);}
    #undef HASH_U32
    #undef HASH_TEXT
    #undef HASH_BYTE
    return h;
}
#endif

int fl_load(const char*path,FlConfig*c,char*err,size_t en){
    FILE*f;char line[1024],*v[40];unsigned ln=0;memset(c,0,sizeof(*c));c->shift=FL_SHIFT_DEFAULT;c->mask=0x0F000000u;c->table_base=1000;c->rule_base=11000;
    f=fopen(path,"rb");if(!f){msg(err,en,"open %s: %s",path,strerror(errno));return -1;}
    while(fgets(line,sizeof line,f)){int n;ln++;if(strchr(line,'\0')==NULL||strlen(line)>=sizeof(line)-1){fclose(f);msg(err,en,"line %u too long",ln);return -1;}n=toks(line,v,40);if(!n)continue;
        if(!strcmp(v[0],"lan")&&n>=3){if(!safe_name(v[1],sizeof c->lan_if)){fclose(f);msg(err,en,"line %u invalid lan interface",ln);return -1;}cp(c->lan_if,sizeof c->lan_if,v[1]);cp(c->lan[0],sizeof c->lan[0],v[2]);if(n>3)cp(c->lan[1],sizeof c->lan[1],v[3]);}
        else if(!strcmp(v[0],"bypass")&&n==2&&c->nbypass<FL_MAX_BYPASS)cp(c->bypass[c->nbypass++],FL_STR,v[1]);
        else if(!strcmp(v[0],"mark")&&n==3){long a,b;if(number(v[1],0,INT_MAX,&a)||number(v[2],1,INT_MAX,&b)){fclose(f);msg(err,en,"line %u invalid mark",ln);return -1;}if(a!=0){fclose(f);msg(err,en,"line %u mark base is not supported, use reserves",ln);return -1;}c->mask=(unsigned)b;}
        else if(!strcmp(v[0],"reserves")&&n==4){long a,b,d;if(number(v[1],0,28,&a)||number(v[2],1000,30000,&b)||number(v[3],1000,30000,&d)){fclose(f);msg(err,en,"line %u invalid reserves",ln);return -1;}c->shift=(unsigned)a;c->table_base=(unsigned)b;c->rule_base=(unsigned)d;}
        else if(!strcmp(v[0],"default")&&n==2)cp(c->default_group,sizeof c->default_group,v[1]);
        else if(!strcmp(v[0],"wan")&&((n==6)||(n==8)||(n==9))&&c->nwans<FL_MAX_WANS){FlWan*w=&c->wans[c->nwans];long x;if(number(v[1],1,14,&x)){fclose(f);msg(err,en,"line %u invalid wan id",ln);return -1;}w->id=(int)x;
            if(n>=8){cp(w->name,sizeof w->name,v[2]);cp(w->ifname,sizeof w->ifname,v[3]);cp(w->gateway,sizeof w->gateway,v[4]);cp(w->local,sizeof w->local,v[5]);cp(w->source,sizeof w->source,v[6]);w->metric=100;w->weight=1;if(number(v[7],1,32767,&x)){fclose(f);msg(err,en,"line %u invalid metric",ln);return -1;}w->metric=(int)x;if(n>=9&&number(v[8],1,1000,&x)){fclose(f);msg(err,en,"line %u invalid weight",ln);return -1;}if(n>=9)w->weight=(int)x;}
            else{snprintf(w->name,sizeof w->name,"wan%d",w->id);cp(w->ifname,sizeof w->ifname,v[2]);cp(w->gateway,sizeof w->gateway,v[3]);cp(w->local,sizeof w->local,v[4]);cp(w->source,sizeof w->source,v[5]);w->metric=100;w->weight=1;}w->family=strchr(w->local,':')?6:4;w->table=(int)c->table_base+w->id;c->nwans++;}
        else if(!strcmp(v[0],"probe")&&n>=3){long id;int wi;if(number(v[1],1,14,&id)||(wi=find_wan(c,(int)id))<0){fclose(f);msg(err,en,"line %u invalid probe wan",ln);return -1;}for(int i=2;i<n&&c->wans[wi].nprobes<FL_MAX_PROBES;i++)cp(c->wans[wi].probe[c->wans[wi].nprobes++],FL_STR,v[i]);}
        else if(!strcmp(v[0],"group")&&n>=5&&c->ngroups<FL_MAX_GROUPS){FlGroup*g=&c->groups[c->ngroups++];cp(g->name,sizeof g->name,v[1]);cp(g->mode,sizeof g->mode,v[2]);cp(g->select,sizeof g->select,v[3]);for(int i=4;i<n;i++){char *q=strchr(v[i],':'),*r=q?strchr(q+1,':'):NULL;long id=0,me=100,we=1;if(q)*q=0;if(r)*r=0;if(number(v[i],1,14,&id)|| (q&&number(q+1,1,32767,&me)) || (r&&number(r+1,1,1000,&we))){fclose(f);msg(err,en,"line %u invalid group member",ln);return -1;}if(g->count>=FL_MAX_WANS){fclose(f);msg(err,en,"line %u too many members",ln);return -1;}g->members[g->count++]=(FlMember){(int)id,(int)me,(int)we};}}
        else if((!strcmp(v[0],"rule")||!strcmp(v[0],"fallback"))&&n==7&&c->nrules<FL_MAX_RULES){FlRule*r=&c->rules[c->nrules++];long x;r->fallback=!strcmp(v[0],"fallback");r->family=0;if(strcmp(v[1],"*")&&(number(v[1],4,6,&x))){fclose(f);msg(err,en,"line %u invalid family",ln);return -1;}if(strcmp(v[1],"*"))r->family=(int)x;cp(r->src,sizeof r->src,v[2]);cp(r->dst,sizeof r->dst,v[3]);cp(r->proto,sizeof r->proto,v[4]);r->dport=0;if(strcmp(v[5],"*")&&(number(v[5],1,65535,&x))){fclose(f);msg(err,en,"line %u invalid dport",ln);return -1;}if(strcmp(v[5],"*"))r->dport=(int)x;cp(r->group,sizeof r->group,v[6]);}
        else if(!strcmp(v[0],"service")&&n==3&&c->nservices<FL_MAX_SERVICES){FlService*s=&c->services[c->nservices++];char*e;unsigned long id=strtoul(v[1],&e,10);if(*e||!id||id>UINT_MAX){fclose(f);msg(err,en,"line %u invalid service",ln);return -1;}s->id=id;cp(s->group,sizeof s->group,v[2]);}
        else {fclose(f);msg(err,en,"line %u invalid directive",ln);return -1;}
    }
    fclose(f);return fl_validate(c,err,en);
}

int fl_validate(const FlConfig*c,char*err,size_t en){
    if(!c->lan_if[0]||!safe_name(c->lan_if,sizeof c->lan_if)||!c->lan[0][0]){msg(err,en,"lan is required");return -1;}
    if(!c->nwans){msg(err,en,"at least one wan required");return -1;}if(!c->default_group[0]||find_group(c,c->default_group)<0){msg(err,en,"default group missing");return -1;}
    if(!c->mask||c->shift>28||(c->mask>>c->shift)==0){msg(err,en,"invalid mark reservation");return -1;}
    for(size_t i=0;i<c->nbypass;i++)if(!safe_atom(c->bypass[i],FL_STR)){msg(err,en,"invalid bypass prefix");return -1;}
    for(size_t i=0;i<c->nwans;i++){const FlWan*w=&c->wans[i];if(find_wan(c,w->id)!=(int)i||!safe_name(w->ifname,sizeof w->ifname)||!w->local[0]||!safe_atom(w->local,FL_STR)||!safe_atom(w->source,FL_STR)){msg(err,en,"invalid or duplicate wan %d",w->id);return -1;}if(w->gateway[0]&&strcmp(w->gateway,"-")&&!safe_atom(w->gateway,FL_STR)){msg(err,en,"invalid wan gateway");return -1;}for(size_t j=i+1;j<c->nwans;j++)if(c->wans[j].id==w->id){msg(err,en,"duplicate wan id");return -1;}}
    for(size_t i=0;i<c->ngroups;i++){const FlGroup*g=&c->groups[i];if(!safe_name(g->name,sizeof g->name)||(strcmp(g->mode,"balanced")&&strcmp(g->mode,"main")&&strcmp(g->mode,"block"))||(strcmp(g->select,"random")&&strcmp(g->select,"sticky"))||!g->count){msg(err,en,"invalid group %s",g->name);return -1;}for(int j=0;j<g->count;j++)if(find_wan(c,g->members[j].id)<0){msg(err,en,"group %s unknown wan",g->name);return -1;}}
    for(size_t i=0;i<c->ngroups;i++)for(size_t j=i+1;j<c->ngroups;j++)if(!strcmp(c->groups[i].name,c->groups[j].name)){msg(err,en,"duplicate group");return -1;}
    for(size_t i=0;i<c->nrules;i++){if(find_group(c,c->rules[i].group)<0||!safe_match(c->rules[i].src,FL_STR)||!safe_match(c->rules[i].dst,FL_STR)||!safe_match(c->rules[i].proto,8)){msg(err,en,"rule references invalid group or match");return -1;}if(strcmp(c->rules[i].proto,"*")&&strcmp(c->rules[i].proto,"tcp")&&strcmp(c->rules[i].proto,"udp")&&strcmp(c->rules[i].proto,"icmp")&&strcmp(c->rules[i].proto,"icmpv6")){msg(err,en,"invalid rule protocol");return -1;}if(c->rules[i].dport&&(strcmp(c->rules[i].proto,"tcp")&&strcmp(c->rules[i].proto,"udp"))){msg(err,en,"dport requires tcp or udp");return -1;}if(!strcmp(c->rules[i].proto,"*")&&c->rules[i].dport){msg(err,en,"wildcard protocol cannot specify dport");return -1;}}
    for(size_t i=0;i<c->nservices;i++){if(find_group(c,c->services[i].group)<0){msg(err,en,"service references unknown group");return -1;}for(size_t j=i+1;j<c->nservices;j++)if(c->services[i].id==c->services[j].id){msg(err,en,"duplicate service id");return -1;}}
    return 0;
}

static void emit_match(FILE*out,const FlRule*r){
    if(r->family==4)fputs("meta nfproto ipv4 ",out);else if(r->family==6)fputs("meta nfproto ipv6 ",out);
    if(strcmp(r->src,"*")){int v6=r->family==6||strchr(r->src,':');fprintf(out,"%s saddr %s ",v6?"ip6":"ip",r->src);}
    if(strcmp(r->dst,"*")){int v6=r->family==6||strchr(r->dst,':');fprintf(out,"%s daddr %s ",v6?"ip6":"ip",r->dst);}
    if(strcmp(r->proto,"*"))fprintf(out,"%s ",r->proto);
    if(r->dport)fprintf(out,"dport %d ",r->dport);
}
static int healthy(int id){FILE*f=fopen(HEALTH_FILE,"r");char l[64];int x=1;if(!f)return 1;while(fgets(l,sizeof l,f)){int i,h;if(sscanf(l,"%d %d",&i,&h)==2&&i==id){x=h;break;}}fclose(f);return x;}
static int active_state(void){FILE*f=fopen(STATE_FILE,"r");char l[64];int x=0;if(!f)return 0;while(fgets(l,sizeof l,f))if(!strncmp(l,"active=",7)){x=atoi(l+7);break;}fclose(f);return x;}
#ifndef _WIN32
static int state_topology_hash(uint32_t*out){FILE*f=fopen(STATE_FILE,"r");char l[96],*e;unsigned long v;if(!f)return -1;while(fgets(l,sizeof l,f))if(!strncmp(l,"topology_hash=",14)){errno=0;v=strtoul(l+14,&e,16);fclose(f);if(errno||(*e&&*e!='\n')||v>UINT32_MAX)return -1;*out=(uint32_t)v;return 0;}fclose(f);return -1;}
#endif
static void emit_leases(const FlConfig*c,FILE*out){FILE*f=fopen(LEARN_FILE,"r");char l[512],a[FL_STR],b[FL_STR],proto[8],svc[64];unsigned port,ttl;long long now=(long long)time(NULL);if(!f)return;while(fgets(l,sizeof l,f)){long long ts;unsigned long id;if(sscanf(l,"%63s %63s %7s %u %63s %u %lld",a,b,proto,&port,svc,&ttl,&ts)!=7)continue;if(now-ts>(long long)ttl)continue;char*e;id=strtoul(svc,&e,10);if(*e)continue;for(size_t i=0;i<c->nservices;i++)if(c->services[i].id==id&&safe_atom(a,FL_STR)&&safe_atom(b,FL_STR)){const char *af=strchr(a,':')?"ip6":"ip", *bf=strchr(b,':')?"ip6":"ip";fprintf(out,"add rule inet flowloom prerouting iifname \"%s\" %s saddr %s %s daddr %s %s dport %u ct state new ct mark & 0x%X == 0 jump g_%s\n",c->lan_if,af,a,bf,b,proto,port,c->mask,c->services[i].group);break;}}fclose(f);}
int fl_emit_nft(const FlConfig*c,FILE*out){
    fprintf(out,"add table inet flowloom\nadd chain inet flowloom prerouting { type filter hook prerouting priority -150; policy accept; }\n");
    fprintf(out,"add rule inet flowloom prerouting ct mark & 0x%X != 0 meta mark set meta mark & 0x%X | ct mark & 0x%X\n",c->mask,markclear(c),c->mask);
    for(size_t i=0;i<c->nbypass;i++)fprintf(out,"add rule inet flowloom prerouting ip daddr %s return\n",c->bypass[i]);
    for(size_t g=0;g<c->ngroups;g++){
        const FlGroup*gr=&c->groups[g]; int min=INT_MAX,total=0;
        for(int i=0;i<gr->count;i++) if(healthy(gr->members[i].id)&&gr->members[i].metric<min) min=gr->members[i].metric;
        fprintf(out,"add chain inet flowloom g_%s\n",gr->name);
        if(min==INT_MAX){ fprintf(out,"add rule inet flowloom g_%s %s\n",gr->name,!strcmp(gr->mode,"block")?"drop":"return"); continue; }
        for(int i=0;i<gr->count;i++) if(healthy(gr->members[i].id)&&gr->members[i].metric==min) total+=gr->members[i].weight;
        if(!total) total=1;
        if(strcmp(gr->mode,"block")) {
            /* Declare all target chains before any jump/vmap references. */
            for(int i=0;i<gr->count;i++) if(healthy(gr->members[i].id)&&gr->members[i].metric==min)
                fprintf(out,"add chain inet flowloom set_%s_%d\n",gr->name,gr->members[i].id);
            if(!strcmp(gr->mode,"main")) {
                for(int i=0;i<gr->count;i++) if(healthy(gr->members[i].id)&&gr->members[i].metric==min){
                    fprintf(out,"add rule inet flowloom g_%s jump set_%s_%d\n",gr->name,gr->name,gr->members[i].id); break;
                }
            } else {
                fprintf(out,"add rule inet flowloom g_%s numgen random mod %d vmap { ",gr->name,total);
                int k=0,first=1;
                for(int i=0;i<gr->count;i++) if(healthy(gr->members[i].id)&&gr->members[i].metric==min)
                    for(int j=0;j<gr->members[i].weight;j++) { if(!first) fputs(", ",out); fprintf(out,"%d : jump set_%s_%d",k++,gr->name,gr->members[i].id); first=0; }
                fputs(" }\n",out);
            }
            for(int i=0;i<gr->count;i++) if(healthy(gr->members[i].id)&&gr->members[i].metric==min)
                fprintf(out,"add rule inet flowloom set_%s_%d ct mark set ct mark & 0x%X | 0x%X meta mark set meta mark & 0x%X | 0x%X return\n",gr->name,gr->members[i].id,markclear(c),markval(c,gr->members[i].id),markclear(c),markval(c,gr->members[i].id));
        } else fprintf(out,"add rule inet flowloom g_%s drop\n",gr->name);
    }
    emit_leases(c,out);
    for(int pass=0;pass<2;pass++)for(size_t r=0;r<c->nrules;r++){const FlRule*x=&c->rules[r];if((pass==0&&x->fallback)||(pass==1&&!x->fallback))continue;fprintf(out,"add rule inet flowloom prerouting iifname \"%s\" ",c->lan_if);emit_match(out,x);fprintf(out,"ct state new ct mark & 0x%X == 0 jump g_%s\n",c->mask,x->group);}
    fprintf(out,"add rule inet flowloom prerouting iifname \"%s\" ct state new ct mark & 0x%X == 0 jump g_%s\n",c->lan_if,c->mask,c->default_group);return 0;
}
int fl_emit_ip(const FlConfig*c,FILE*out){for(size_t i=0;i<c->nwans;i++){const FlWan*w=&c->wans[i];if(w->gateway[0]&&strcmp(w->gateway,"-"))fprintf(out,"ip route replace default via %s dev %s onlink table %d\n",w->gateway,w->ifname,w->table);else fprintf(out,"ip route replace default dev %s table %d\n",w->ifname,w->table);if(strcmp(w->source,"-")&&strcmp(w->source,"0.0.0.0/0")&&strcmp(w->source,"::/0"))fprintf(out,"ip route replace %s dev %s table %d\n",w->source,w->ifname,w->table);fprintf(out,"ip rule add fwmark 0x%X/0x%X table %d priority %u\n",markval(c,w->id),c->mask,w->table,c->rule_base+(unsigned)w->id);}return 0;}
#ifndef _WIN32
static int execv_wait(char *const a[]){pid_t p=fork();if(p<0)return -1;if(!p){execvp(a[0],a);_exit(127);}int st;while(waitpid(p,&st,0)<0&&errno==EINTR){}return WIFEXITED(st)?WEXITSTATUS(st):-1;}
static int nft_run(const char*path,int check){char *a[5]={(char*)"nft",check?(char*)"-c":(char*)"-f",(char*)path,NULL};if(check){a[1]=(char*)"-c";a[2]=(char*)"-f";a[3]=(char*)path;}return execv_wait(a);}
static int nft_table_exists(void){char *a[]={(char*)"nft",(char*)"list",(char*)"table",(char*)"inet",(char*)"flowloom",NULL};return execv_wait(a)==0;}
static void ip_remove_one(const FlConfig*c,const FlWan*w);
static void rollback_policy(const FlConfig*c,size_t applied){
    /* The nft batch is transactional, but route/rule commands are not.  If a
       later commit step fails, remove everything this invocation installed so
       the kernel is not left with an active policy that has no state file. */
    char p[PATH_MAX];
    snprintf(p,sizeof p,"%s/rollback.%ld.nft",RUNDIR,(long)getpid());
    FILE*f=fopen(p,"w");
    if(f){fputs("destroy table inet flowloom\n",f);fclose(f);(void)nft_run(p,0);unlink(p);}
    for(size_t i=0;i<applied;i++)ip_remove_one(c,&c->wans[i]);
    unlink(STATE_FILE);
}
static int write_file(const char*path, const FlConfig*c,int destroy){FILE*f=fopen(path,"w");if(!f)return -1;if(destroy)fputs("destroy table inet flowloom\n",f);if(fl_emit_nft(c,f)!=0){fclose(f);return -1;}return fclose(f);}
static void ensure_dir(void){if(mkdir(RUNDIR,0700)&&errno!=EEXIST)return;chmod(RUNDIR,0700);}
static int ip_apply_one(const FlConfig*c,const FlWan*w){
    char table[16],prio[16],mark[40];
    snprintf(table,sizeof table,"%d",w->table);snprintf(prio,sizeof prio,"%u",c->rule_base+(unsigned)w->id);
    char *family=(w->family==6)?(char*)"-6":(char*)"-4";
    char *r[16];int n=0;r[n++]=(char*)"ip";r[n++]=family;r[n++]=(char*)"route";r[n++]=(char*)"replace";r[n++]=(char*)"default";
    if(w->gateway[0]&&strcmp(w->gateway,"-")){r[n++]=(char*)"via";r[n++]=(char*)w->gateway;}r[n++]=(char*)"dev";r[n++]=(char*)w->ifname;if(w->gateway[0]&&strcmp(w->gateway,"-"))r[n++]=(char*)"onlink";r[n++]=(char*)"table";r[n++]=table;r[n]=NULL;
    if(execv_wait(r)!=0)return -1;
    if(strcmp(w->source,"-")&&strcmp(w->source,"0.0.0.0/0")&&strcmp(w->source,"::/0")){n=0;r[n++]=(char*)"ip";r[n++]=family;r[n++]=(char*)"route";r[n++]=(char*)"replace";r[n++]=(char*)w->source;r[n++]=(char*)"dev";r[n++]=(char*)w->ifname;r[n++]=(char*)"table";r[n++]=table;r[n]=NULL;if(execv_wait(r)!=0)return -1;}
    n=0;r[n++]=(char*)"ip";r[n++]=family;r[n++]=(char*)"rule";r[n++]=(char*)"del";r[n++]=(char*)"fwmark";snprintf(mark,sizeof mark,"0x%X/0x%X",markval(c,w->id),c->mask);r[n++]=mark;r[n++]=(char*)"table";r[n++]=table;r[n++]=(char*)"priority";r[n++]=prio;r[n]=NULL;(void)execv_wait(r);n=0;r[n++]=(char*)"ip";r[n++]=family;r[n++]=(char*)"rule";r[n++]=(char*)"add";r[n++]=(char*)"fwmark";r[n++]=mark;r[n++]=(char*)"table";r[n++]=table;r[n++]=(char*)"priority";r[n]=NULL;
    return execv_wait(r);
}
static void ip_remove_one(const FlConfig*c,const FlWan*w){
    char prio[16],table[16];snprintf(prio,sizeof prio,"%u",c->rule_base+(unsigned)w->id);snprintf(table,sizeof table,"%d",w->table);
    char *family=(w->family==6)?(char*)"-6":(char*)"-4";
    char mark[40];snprintf(mark,sizeof mark,"0x%X/0x%X",markval(c,w->id),c->mask);
    char *a[]={(char*)"ip",family,(char*)"rule",(char*)"del",(char*)"fwmark",mark,(char*)"table",table,(char*)"priority",prio,NULL};(void)execv_wait(a);
    char *b[16];int n=0;b[n++]=(char*)"ip";b[n++]=family;b[n++]=(char*)"route";b[n++]=(char*)"del";b[n++]=(char*)"default";
    if(w->gateway[0]&&strcmp(w->gateway,"-")){b[n++]=(char*)"via";b[n++]=(char*)w->gateway;}
    b[n++]=(char*)"dev";b[n++]=(char*)w->ifname;if(w->gateway[0]&&strcmp(w->gateway,"-"))b[n++]=(char*)"onlink";b[n++]=(char*)"table";b[n++]=table;b[n]=NULL;(void)execv_wait(b);
    if(strcmp(w->source,"-")&&strcmp(w->source,"0.0.0.0/0")&&strcmp(w->source,"::/0")){
        n=0;b[n++]=(char*)"ip";b[n++]=family;b[n++]=(char*)"route";b[n++]=(char*)"del";b[n++]=(char*)w->source;b[n++]=(char*)"dev";b[n++]=(char*)w->ifname;b[n++]=(char*)"table";b[n++]=table;b[n]=NULL;(void)execv_wait(b);
    }
}
#endif
int fl_apply(const FlConfig*c,int reload,char*err,size_t en){
#ifdef _WIN32
(void)c;(void)reload;msg(err,en,"apply unsupported on Windows build");return -1;
#else
ensure_dir();
if(reload&&active_state()){uint32_t saved;if(state_topology_hash(&saved)||saved!=topology_hash(c)){msg(err,en,"reload changes routing topology; stop then apply is required");return -1;}}
char path[PATH_MAX];snprintf(path,sizeof path,"%s/candidate.%ld.nft",RUNDIR,(long)getpid());if(write_file(path,c,1)){msg(err,en,"cannot write nft candidate");return -1;}if(nft_run(path,1)){unlink(path);msg(err,en,"nft syntax check failed");return -1;}/* nft applies a single -f batch transactionally. The destroy/add sequence
  therefore leaves the old table in place if any rule fails in the kernel. */
size_t applied=0;
/* A reload only replaces nftables classification.  Route tables and rules
   are topology state and remain untouched after the topology hash check. */
if(!reload) for(size_t i=0;i<c->nwans;i++){if(ip_apply_one(c,&c->wans[i])){for(size_t j=0;j<applied;j++)ip_remove_one(c,&c->wans[j]);unlink(path);msg(err,en,"ip route/rule apply failed for wan %d",c->wans[i].id);return -1;}applied++;}
if(nft_run(path,0)){for(size_t j=0;j<applied;j++)ip_remove_one(c,&c->wans[j]);unlink(path);msg(err,en,"nft apply failed, existing table was retained and route changes were rolled back");return -1;}
unlink(path);FILE*s=fopen(STATE_FILE,"w");if(!s){rollback_policy(c,applied);msg(err,en,"cannot write policy state; policy was rolled back");return -1;}fprintf(s,"active=1\ntime=%lld\ntopology_hash=%08X\n",(long long)time(NULL),topology_hash(c));if(fclose(s)){rollback_policy(c,applied);msg(err,en,"cannot commit policy state; policy was rolled back");return -1;}return 0;
#endif
}
int fl_stop(char*err,size_t en){
(void)err;(void)en;
#ifdef _WIN32
return -1;
#else
 ensure_dir();char p[PATH_MAX];snprintf(p,sizeof p,"%s/stop.%ld.nft",RUNDIR,(long)getpid());FILE*f=fopen(p,"w");if(!f)return -1;fputs("destroy table inet flowloom\n",f);fclose(f);int rc=nft_run(p,0);unlink(p);if(rc&&nft_table_exists()){msg(err,en,"nft stop failed");return -1;}unlink(STATE_FILE);return 0;
#endif
}
int fl_stop_config(const FlConfig*c,char*err,size_t en){
    int rc=fl_stop(err,en);
#ifndef _WIN32
    if(!rc&&c)for(size_t i=0;i<c->nwans;i++)ip_remove_one(c,&c->wans[i]);
#else
    (void)c;
#endif
    return rc;
}
#ifndef _WIN32
static int probe(const FlWan*w,const char*dst){char *a[]={(char*)"ping",(char*)"-I",(char*)w->ifname,(char*)"-c",(char*)"1",(char*)"-W",(char*)"1",(char*)dst,NULL};return execv_wait(a)==0;}
static int prune_leases(void){FILE*in=fopen(LEARN_FILE,"r");if(!in)return 0;char tmp[PATH_MAX];snprintf(tmp,sizeof tmp,"%s/prune.%ld",RUNDIR,(long)getpid());FILE*out=fopen(tmp,"w");if(!out){fclose(in);return -1;}char l[512],a[FL_STR],b[FL_STR],proto[8],svc[64];unsigned port,ttl;long long ts,now=(long long)time(NULL);int changed=0;while(fgets(l,sizeof l,in)){if(sscanf(l,"%63s %63s %7s %u %63s %u %lld",a,b,proto,&port,svc,&ttl,&ts)!=7||ts<0||now-ts>(long long)ttl){changed=1;continue;}fputs(l,out);}fclose(in);if(fclose(out)||rename(tmp,LEARN_FILE)){unlink(tmp);return -1;}return changed;}
#endif
int fl_tick(const FlConfig*c,char*err,size_t en){
#ifdef _WIN32
(void)c;msg(err,en,"tick unsupported on Windows build");return -1;
#else
ensure_dir();int changed=0,health[FL_MAX_WANS];for(size_t i=0;i<c->nwans;i++){int ok=1;if(c->wans[i].nprobes){ok=0;for(int j=0;j<c->wans[i].nprobes;j++)if(probe(&c->wans[i],c->wans[i].probe[j])){ok=1;break;}}health[i]=ok;if(healthy(c->wans[i].id)!=ok)changed=1;}char tmp[PATH_MAX];snprintf(tmp,sizeof tmp,"%s/health.tmp.%ld",RUNDIR,(long)getpid());FILE*f=fopen(tmp,"w");if(!f){msg(err,en,"health: %s",strerror(errno));return -1;}for(size_t i=0;i<c->nwans;i++)fprintf(f,"%d %d\n",c->wans[i].id,health[i]);if(fclose(f)||rename(tmp,HEALTH_FILE)){unlink(tmp);msg(err,en,"health write failed");return -1;}int pr=prune_leases();if(pr<0){msg(err,en,"learn prune failed");return -1;}changed|=pr;FILE*s=fopen(STATE_FILE,"a");if(s){fprintf(s,"tick=%lld\n",(long long)time(NULL));fclose(s);}if(changed&&active_state()){char apply_err[256]={0};if(fl_apply(c,1,apply_err,sizeof apply_err)){msg(err,en,"tick policy refresh failed: %s",apply_err);return -1;}}return 0;
#endif
}
int fl_learn(const FlConfig*c,FILE*in,char*err,size_t en){
#ifndef _WIN32
ensure_dir();char tmp[PATH_MAX];snprintf(tmp,sizeof tmp,"%s/learn.tmp.%ld",RUNDIR,(long)getpid());FILE*f=fopen(tmp,"w");if(!f){msg(err,en,"learn: %s",strerror(errno));return -1;}char l[512],a[FL_STR],b[FL_STR],proto[8],svc[64];unsigned port,ttl;size_t n=0;while(fgets(l,sizeof l,in)&&n<FL_MAX_LEASES){if(sscanf(l,"%63s %63s %7s %u %63s %u",a,b,proto,&port,svc,&ttl)!=6)continue;if((strcmp(proto,"tcp")&&strcmp(proto,"udp"))||port>65535||ttl<1||ttl>120)continue;char*e;unsigned long id=strtoul(svc,&e,10);if(*e||!id||id>UINT_MAX)continue;int ok=0;for(size_t i=0;i<c->nservices;i++)if(c->services[i].id==id){ok=1;break;}if(!ok)continue;fprintf(f,"%s %s %s %u %lu %u %lld\n",a,b,proto,port,id,ttl,(long long)time(NULL));n++;}if(fclose(f)||rename(tmp,LEARN_FILE)){unlink(tmp);msg(err,en,"learn rename failed");return -1;}if(active_state()){char apply_err[256]={0};if(fl_apply(c,1,apply_err,sizeof apply_err)){msg(err,en,"learn policy refresh failed: %s",apply_err);return -1;}}return 0;
#else
(void)c;(void)in;msg(err,en,"learn unsupported on Windows build");return -1;
#endif
}
static unsigned long long stat_if(const char*dev,const char*name){char p[PATH_MAX],b[64];snprintf(p,sizeof p,"/sys/class/net/%s/statistics/%s",dev,name);FILE*f=fopen(p,"r");if(!f)return 0;unsigned long long x=0;if(fgets(b,sizeof b,f))x=strtoull(b,NULL,10);fclose(f);return x;}
int fl_status(const FlConfig*c,FILE*out){int active=active_state();long long tm=0;FILE*f=fopen(STATE_FILE,"r");char l[128];if(f){while(fgets(l,sizeof l,f)){if(!strncmp(l,"time=",5))tm=atoll(l+5);}fclose(f);}long long age=tm?(long long)time(NULL)-tm:-1;fprintf(out,"{\"active\":%s,\"age_s\":",active?"true":"false");if(age<0)fputs("null",out);else fprintf(out,"%lld",age);fputs(",\"lines\":[",out);for(size_t i=0;i<c->nwans;i++){if(i)fputc(',',out);fprintf(out,"{\"id\":%d,\"dev\":\"%s\",\"family\":%d,\"health\":\"%s\",\"tx_bytes\":\"%llu\",\"rx_bytes\":\"%llu\"}",c->wans[i].id,c->wans[i].ifname,c->wans[i].family,healthy(c->wans[i].id)?"up":"down",stat_if(c->wans[i].ifname,"tx_bytes"),stat_if(c->wans[i].ifname,"rx_bytes"));}fputs("]}\n",out);return 0;}
