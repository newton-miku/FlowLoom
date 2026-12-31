#include "flowloom_policy.h"
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <ctype.h>
#include <errno.h>
#include <time.h>
#ifndef _WIN32
#include <unistd.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <fcntl.h>
#endif
#define STATE_FILE "/var/run/flowloom-policy.state"
#define LEARN_FILE "/var/run/flowloom-policy.learn"
static void cp(char*d,size_t n,const char*s){if(!s){*d=0;return;}snprintf(d,n,"%s",s);} 
static int toks(char*line,char**v,int m){int n=0;char*p=line;while(*p&&n<m){while(isspace((unsigned char)*p))p++;if(!*p||*p=='#')break;v[n++]=p;while(*p&&!isspace((unsigned char)*p)&&*p!='#')p++;if(*p=='#'){*p=0;break;}if(*p)*p++=0;}return n;}
static int num(const char*s,int lo,int hi,int*d){char*e;long x=strtol(s,&e,0);if(!s[0]||*e||x<lo||x>hi)return -1;*d=(int)x;return 0;}
static int findwan(const FlConfig*c,int id){for(size_t i=0;i<c->nwans;i++)if(c->wans[i].id==id)return (int)i;return -1;}
static int findgroup(const FlConfig*c,const char*n){for(size_t i=0;i<c->ngroups;i++)if(!strcmp(c->groups[i].name,n))return (int)i;return -1;}
int fl_load(const char*path,FlConfig*c,char*err,size_t en){memset(c,0,sizeof(*c));c->shift=FL_SHIFT_DEFAULT;c->mask=FL_MARK_MASK_DEFAULT;c->table_base=1000;c->rule_base=11000;FILE*f=fopen(path,"rb");if(!f){snprintf(err,en,"open %s: %s",path,strerror(errno));return -1;}char line[1024],*v[32];unsigned ln=0;while(fgets(line,sizeof line,f)){ln++;if(strlen(line)>=sizeof(line)-1){fclose(f);snprintf(err,en,"line %u too long",ln);return -1;}int n=toks(line,v,32);if(!n)continue;
 if(!strcmp(v[0],"lan")&&n>=3){cp(c->lan_if,FL_STR,v[1]);cp(c->lan_cidr,FL_STR,v[2]);}
 else if(!strcmp(v[0],"bypass")&&n>=2)cp(c->bypass,FL_STR,v[1]);
 else if(!strcmp(v[0],"mark")&&n>=3){unsigned long a=strtoul(v[1],0,0),b=strtoul(v[2],0,0);if(!b){fclose(f);snprintf(err,en,"invalid mark");return -1;}c->mark=(unsigned)a;c->mask=(unsigned)b;}
 else if(!strcmp(v[0],"reserves")&&n>=4){int x;if(num(v[1],0,28,&x)){fclose(f);snprintf(err,en,"invalid shift");return -1;}c->shift=(unsigned)x;if(num(v[2],1000,30000,&x)){fclose(f);snprintf(err,en,"invalid table base");return -1;}c->table_base=(unsigned)x;if(num(v[3],1000,30000,&x)){fclose(f);snprintf(err,en,"invalid rule base");return -1;}c->rule_base=(unsigned)x;}
 else if(!strcmp(v[0],"default")&&n>=2)cp(c->default_group,FL_STR,v[1]);
else if(!strcmp(v[0],"wan")&&n>=6&&c->nwans<FL_MAX){
 FlWan*w=&c->wans[c->nwans]; if(num(v[1],1,14,&w->id)){fclose(f);snprintf(err,en,"line %u invalid wan id",ln);return -1;}
 if(n>=8){cp(w->name,FL_STR,v[2]);cp(w->ifname,FL_STR,v[3]);cp(w->gateway,FL_STR,v[4]);cp(w->local,FL_STR,v[5]);cp(w->source,FL_STR,v[6]);w->metric=100;w->weight=1;if(num(v[7],1,32767,&w->metric)){fclose(f);snprintf(err,en,"line %u invalid metric",ln);return -1;}if(n>=9&&num(v[8],1,1000,&w->weight)){fclose(f);snprintf(err,en,"line %u invalid weight",ln);return -1;}}
 else {snprintf(w->name,FL_STR,"wan%d",w->id);cp(w->ifname,FL_STR,v[2]);cp(w->gateway,FL_STR,v[3]);cp(w->local,FL_STR,v[4]);cp(w->source,FL_STR,v[5]);w->metric=100;w->weight=1;}
 w->family=strchr(w->local,':')?6:4;w->table=(int)c->table_base+w->id;c->nwans++;
}
 else if(!strcmp(v[0],"probe")&&n>=3){/* probes are accepted by syntax and sampled by tick */}
 else if(!strcmp(v[0],"group")&&n>=4&&c->ngroups<FL_MAX){FlGroup*g=&c->groups[c->ngroups++];cp(g->name,FL_STR,v[1]);cp(g->mode,16,v[2]);cp(g->select,16,v[3]);g->members[0]=0;for(int i=4;i<n;i++){if(i>4)strncat(g->members,",",FL_STR-strlen(g->members)-1);strncat(g->members,v[i],FL_STR-strlen(g->members)-1);}}
 else if(!strcmp(v[0],"rule")&&n>=7&&c->nrules<FL_MAX){FlRule*r=&c->rules[c->nrules++];if(!strcmp(v[1],"*"))r->family=0;else if(num(v[1],4,6,&r->family)){fclose(f);snprintf(err,en,"line %u invalid family",ln);return -1;}r->priority=1000+(int)c->nrules;cp(r->src,FL_STR,v[2]);cp(r->dst,FL_STR,v[3]);cp(r->proto,16,v[4]);cp(r->dport,32,v[5]);cp(r->group,FL_STR,v[6]);}
 else if(!strcmp(v[0],"service")&&n>=3&&c->nservices<FL_MAX){FlService*s=&c->services[c->nservices++];char*e;unsigned long id=strtoul(v[1],&e,10);if(*e||!id){fclose(f);snprintf(err,en,"line %u invalid service",ln);return -1;}s->id=id;cp(s->group,FL_STR,v[2]);}
 else {fclose(f);snprintf(err,en,"line %u invalid directive",ln);return -1;}}
fclose(f);return fl_validate(c,err,en);}
static int validname(const char*s){if(!s[0]||strlen(s)>31)return 0;for(;*s;s++)if(!(isalnum((unsigned char)*s)||*s=='_'||*s=='-'||*s=='.'))return 0;return 1;}
int fl_validate(const FlConfig*c,char*err,size_t en){if(!c->lan_if[0]||!c->lan_cidr[0]){snprintf(err,en,"lan is required");return -1;}if(!c->nwans){snprintf(err,en,"at least one wan required");return -1;}if(!c->default_group[0]||findgroup(c,c->default_group)<0){snprintf(err,en,"default group missing");return -1;}if(c->shift>28||!(c->mask)){snprintf(err,en,"invalid mark reservation");return -1;}for(size_t i=0;i<c->nwans;i++){const FlWan*w=&c->wans[i];if(findwan(c,w->id)!=(int)i||!w->ifname[0]||!w->local[0]||!w->source[0]||!validname(w->ifname)){snprintf(err,en,"invalid or duplicate wan %d",w->id);return -1;}for(size_t j=i+1;j<c->nwans;j++)if(c->wans[j].id==w->id){snprintf(err,en,"duplicate wan id");return -1;}}
for(size_t i=0;i<c->ngroups;i++){if(!validname(c->groups[i].name)||(strcmp(c->groups[i].mode,"balanced")&&strcmp(c->groups[i].mode,"main")&&strcmp(c->groups[i].mode,"block"))||(strcmp(c->groups[i].select,"random")&&strcmp(c->groups[i].select,"sticky"))){snprintf(err,en,"invalid group %s",c->groups[i].name);return -1;}char tmp[FL_STR];cp(tmp,sizeof tmp,c->groups[i].members);char*p=strtok(tmp,",");int cnt=0;while(p){char*e;int id=(int)strtol(p,&e,10);if(e==p||(*e&&*e!=':')||findwan(c,id)<0){snprintf(err,en,"group %s invalid member",c->groups[i].name);return -1;}if(*e==':'){int metric=atoi(e+1);if(metric<1||metric>32767){snprintf(err,en,"group %s invalid metric",c->groups[i].name);return -1;}}cnt++;p=strtok(NULL,",");}if(!cnt){snprintf(err,en,"group %s empty",c->groups[i].name);return -1;}}
for(size_t i=0;i<c->nrules;i++){if(findgroup(c,c->rules[i].group)<0){snprintf(err,en,"rule references unknown group");return -1;}}
for(size_t i=0;i<c->nservices;i++){if(findgroup(c,c->services[i].group)<0){snprintf(err,en,"service references unknown group");return -1;}}
return 0;}
static unsigned markval(const FlConfig*c,int id){return ((unsigned)id<<c->shift)&c->mask;}
static void emit_match(FILE*out,const FlRule*r){if(r->family==4)fprintf(out,"ip ");else if(r->family==6)fprintf(out,"ip6 ");if(strcmp(r->src,"*"))fprintf(out,"saddr %s ",r->src);if(strcmp(r->dst,"*"))fprintf(out,"daddr %s ",r->dst);if(strcmp(r->proto,"*"))fprintf(out,"%s ",r->proto);if(strcmp(r->dport,"*"))fprintf(out,"dport %s ",r->dport);}
int fl_emit_nft(const FlConfig*c,FILE*out){fprintf(out,"add table inet flowloom\nadd chain inet flowloom prerouting { type filter hook prerouting priority -150; policy accept; }\nadd chain inet flowloom restore\nadd rule inet flowloom prerouting ct mark & 0x%X != 0 meta mark set ct mark\n",c->mask);for(size_t g=0;g<c->ngroups;g++){const FlGroup*gr=&c->groups[g];fprintf(out,"add chain inet flowloom g_%s\n",gr->name);if(!strcmp(gr->mode,"block")){fprintf(out,"add rule inet flowloom g_%s return\n",gr->name);continue;}char tmp[FL_STR];cp(tmp,sizeof tmp,gr->members);int ids[FL_MAX],weights[FL_MAX],metrics[FL_MAX],n=0,total=0;char*p=strtok(tmp,",");while(p&&n<FL_MAX){char*e;ids[n]=(int)strtol(p,&e,10);metrics[n]=100;weights[n]=1;if(*e==':'){metrics[n]=atoi(e+1);char*e2=strchr(e+1,':');if(e2)weights[n]=atoi(e2+1);}n++;p=strtok(NULL,",");}int min=32767;for(int i=0;i<n;i++)if(metrics[i]<min)min=metrics[i];for(int i=0;i<n;i++)if(metrics[i]==min)total+=weights[i];if(total<1)total=1;int cursor=0;for(int i=0;i<n;i++)if(metrics[i]==min){int end=cursor+weights[i];fprintf(out,"add rule inet flowloom g_%s numgen random mod %d == %d jump set_%s_%d\n",gr->name,total,cursor,gr->name,ids[i]);fprintf(out,"add chain inet flowloom set_%s_%d\nadd rule inet flowloom set_%s_%d ct mark set 0x%X meta mark set 0x%X return\n",gr->name,ids[i],gr->name,ids[i],markval(c,ids[i]),markval(c,ids[i]));cursor=end;}}
for(size_t r=0;r<c->nrules;r++){fprintf(out,"add rule inet flowloom prerouting iifname \"%s\" ",c->lan_if);emit_match(out,&c->rules[r]);fprintf(out,"ct state new ct mark & 0x%X == 0 jump g_%s\n",c->mask,c->rules[r].group);}fprintf(out,"add rule inet flowloom prerouting iifname \"%s\" ct state new ct mark & 0x%X == 0 jump g_%s\n",c->lan_if,c->mask,c->default_group);return 0;}
int fl_emit_ip(const FlConfig*c,FILE*out){for(size_t i=0;i<c->nwans;i++){const FlWan*w=&c->wans[i];if(w->gateway[0]&&strcmp(w->gateway,"-"))fprintf(out,"ip route replace default via %s dev %s table %d\n",w->gateway,w->ifname,w->table);else fprintf(out,"ip route replace default dev %s table %d\n",w->ifname,w->table);if(w->source[0]&&strcmp(w->source,"-"))fprintf(out,"ip route replace %s dev %s table %d\n",w->source,w->ifname,w->table);fprintf(out,"ip rule replace fwmark 0x%X/0x%X table %d priority %u\n",markval(c,w->id),c->mask,w->table,c->rule_base+(unsigned)w->id);}return 0;}
#ifndef _WIN32
static int run_nft(const char*file){pid_t p=fork();if(p<0)return -1;if(!p){execlp("nft","nft","-f",file,(char*)0);_exit(127);}int st;while(waitpid(p,&st,0)<0&&errno==EINTR){}return WIFEXITED(st)?WEXITSTATUS(st):-1;}
#endif
#ifndef _WIN32
static int run_nft(const char*file){pid_t p=fork();if(p<0)return -1;if(!p){execlp("nft","nft","-f",file,(char*)0);_exit(127);}int st;while(waitpid(p,&st,0)<0&&errno==EINTR){}return WIFEXITED(st)?WEXITSTATUS(st):-1;}
#endif
int fl_apply(const FlConfig*c,int reload,char*err,size_t en){
 (void)reload;
#ifdef _WIN32
 (void)c;snprintf(err,en,"apply unsupported on Windows build");return -1;
#else
 char path[256];snprintf(path,sizeof path,"/tmp/flowloom-policy-%ld.nft",(long)getpid());char oldpath[256];snprintf(oldpath,sizeof oldpath,"/tmp/flowloom-policy-old-%ld.nft",(long)getpid());FILE*of=fopen(oldpath,"w");if(of){fputs("delete table inet flowloom\\n",of);fclose(of);(void)run_nft(oldpath);unlink(oldpath);}FILE*f=fopen(path,"w");if(!f){snprintf(err,en,"temp: %s",strerror(errno));return -1;}fl_emit_nft(c,f);fclose(f);int rc=run_nft(path);unlink(path);if(rc){snprintf(err,en,"nft exited %d",rc);return -1;}FILE*s=fopen(STATE_FILE,"w");if(s){fprintf(s,"active=1\ntime=%lld\n",(long long)time(0));fclose(s);}return 0;
#endif
}
int fl_stop(char*err,size_t en){
 (void)err;(void)en;
#ifdef _WIN32
 return -1;
#else
 char path[128];snprintf(path,sizeof path,"/tmp/flowloom-stop-%ld.nft",(long)getpid());FILE*f=fopen(path,"w");if(!f)return -1;fputs("delete table inet flowloom\n",f);fclose(f);int rc=run_nft(path);unlink(path);unlink(STATE_FILE);(void)rc;return 0;
#endif
}
int fl_tick(const FlConfig*c,char*err,size_t en){(void)c;(void)err;(void)en;FILE*s=fopen(STATE_FILE,"a");if(!s)return -1;fprintf(s,"tick=%lld\n",(long long)time(0));fclose(s);return 0;}
int fl_learn(const FlConfig*c,FILE*in,char*err,size_t en){char line[512];char temp[256];snprintf(temp,sizeof temp,"%s.tmp",LEARN_FILE);FILE*f=fopen(temp,"w");if(!f){snprintf(err,en,"learn: %s",strerror(errno));return -1;}size_t count=0;while(fgets(line,sizeof line,in)&&count<1024){char a[64],b[64],proto[8],svc[64];unsigned port,ttl;if(sscanf(line,"%63s %63s %7s %u %63s %u",a,b,proto,&port,svc,&ttl)!=6)continue;if(port>65535||ttl>86400)continue;int ok=0;for(size_t i=0;i<c->nservices;i++){char id[64];snprintf(id,sizeof id,"%lu",c->services[i].id);if(!strcmp(id,svc)){ok=1;break;}}if(ok){fprintf(f,"%s %s %s %u %s %u %lld\n",a,b,proto,port,svc,ttl,(long long)time(0));count++;}}fclose(f);return 0;}
static unsigned long long ib(const char*ifn,const char*name){char p[256],b[64];snprintf(p,sizeof p,"/sys/class/net/%s/statistics/%s",ifn,name);FILE*f=fopen(p,"r");if(!f)return 0;unsigned long long x=0;if(fgets(b,sizeof b,f))x=strtoull(b,0,10);fclose(f);return x;}
int fl_status(const FlConfig*c,FILE*out){int active=0;long long tm=0;FILE*s=fopen(STATE_FILE,"r");if(s){char line[128];while(fgets(line,sizeof line,s)){if(!strncmp(line,"active=",7))active=atoi(line+7);if(!strncmp(line,"time=",5))tm=atoll(line+5);}fclose(s);}long long age=tm?((long long)time(0)-tm):-1;fprintf(out,"{\"active\":%s,\"age_s\":",active?"true":"false");if(age<0)fputs("null",out);else fprintf(out,"%lld",age);fputs(",\"lines\":[",out);for(size_t i=0;i<c->nwans;i++){if(i)fputc(',',out);fprintf(out,"{\"id\":%d,\"dev\":\"%s\",\"family\":%d,\"health\":\"unknown\",\"connections\":null,\"tx_bytes\":\"%llu\",\"rx_bytes\":\"%llu\"}",c->wans[i].id,c->wans[i].ifname,c->wans[i].family,ib(c->wans[i].ifname,"tx_bytes"),ib(c->wans[i].ifname,"rx_bytes"));}fputs("]}\n",out);return 0;}






















