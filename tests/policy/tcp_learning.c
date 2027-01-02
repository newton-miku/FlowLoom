/* SPDX-License-Identifier: GPL-2.0-only
 * Run only inside tests/policy/netns.sh. Sockets keep their originating
 * namespace while the test switches back to the isolated policy namespace.
 * Exercise the real daemon ABI, learner, nftables and TCP forwarding path.
 */
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define CLIENT "192.0.2.130"
#define OTHER "192.0.2.131"
#define DESTINATION "192.0.2.10"
static const char request[]="GET / HTTP/1.1\r\nHost: api.github.com\r\n\r\n";
static const char *target=DESTINATION, *payload=request;
static const char response[]="HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK";
static int router,client,listener;
static const char *controller,*config;

struct connection {
    int local,remote;
    unsigned sport;
    char data[96];
};

static void require(int ok,const char *what)
{
    if(!ok){
        fprintf(stderr,"TCP learning test failed at %s (%s)\n",what,strerror(errno));
        exit(1);
    }
}

static struct sockaddr_in address(const char *ip,unsigned port)
{
    struct sockaddr_in addr={0};
    addr.sin_family=AF_INET;
    addr.sin_port=htons((unsigned short)port);
    require(inet_pton(AF_INET,ip,&addr.sin_addr)==1,"parse synthetic IP");
    return addr;
}

static int tcp_socket(int ns,const char *ip,unsigned port)
{
    require(setns(ns,CLONE_NEWNET)==0,"enter test namespace");
    int fd=socket(AF_INET,SOCK_STREAM|SOCK_CLOEXEC,0);
    require(fd>=0,"TCP socket");
    require(setns(router,CLONE_NEWNET)==0,"return to policy namespace");
    struct timeval timeout={.tv_sec=3};
    require(!setsockopt(fd,SOL_SOCKET,SO_RCVTIMEO,&timeout,sizeof timeout)&&
            !setsockopt(fd,SOL_SOCKET,SO_SNDTIMEO,&timeout,sizeof timeout),"set TCP timeouts");
    struct sockaddr_in local=address(ip,port);
    require(!bind(fd,(struct sockaddr *)&local,sizeof local),"bind TCP socket");
    return fd;
}

static void transfer(int sender,int receiver,const char *bytes,size_t size,char *received)
{
    require(send(sender,bytes,size,MSG_NOSIGNAL)==(ssize_t)size,"send HTTP data");
    require(recv(receiver,received,size,MSG_WAITALL)==(ssize_t)size,"receive HTTP data");
    require(!memcmp(received,bytes,size),"HTTP data integrity");
}

static void keep_alive(struct connection *flow)
{
    char buf[sizeof response];
    require(strlen(payload)<sizeof flow->data,"fixture request size");
    transfer(flow->local,flow->remote,payload,strlen(payload),flow->data);
    transfer(flow->remote,flow->local,response,sizeof response-1,buf);
}

static struct connection establish(const char *ip,int expected_wan)
{
    struct connection flow={0};
    flow.local=tcp_socket(client,ip,0);
    struct sockaddr_in remote=address(target,80),local,from;
    socklen_t len=sizeof local;
    require(!connect(flow.local,(struct sockaddr *)&remote,sizeof remote),"TCP handshake");
    require(!getsockname(flow.local,(struct sockaddr *)&local,&len),"TCP source port");
    flow.sport=ntohs(local.sin_port);
    len=sizeof from;
    flow.remote=accept4(listener,(struct sockaddr *)&from,&len,SOCK_CLOEXEC);
    require(flow.remote>=0,"accept TCP connection");
    int wan=from.sin_addr.s_addr==address("198.51.100.1",0).sin_addr.s_addr?1:
            from.sin_addr.s_addr==address("203.0.113.1",0).sin_addr.s_addr?2:0;
    printf("TCP %s:%u reached WAN%d (expected WAN%d)\n",ip,flow.sport,wan,expected_wan);
    require(wan==expected_wan,"TCP WAN selection");
    keep_alive(&flow);
    return flow;
}

static void finish(struct connection flow)
{
    close(flow.local);
    close(flow.remote);
}

static void datagram(int fd,const char *json)
{
    size_t n=strlen(json);
    require(send(fd,json,n,0)==(ssize_t)n,"observer event transport");
}

/* Replace only the kernel event source. The fragment is copied from the
   bytes received by the peer, with the original client port from getsockname.
   The daemon must parse the host and derive the service ID itself. */
static void observe(const struct connection *flow,const char *socket_path)
{
    int fd=socket(AF_UNIX,SOCK_DGRAM|SOCK_CLOEXEC,0);
    require(fd>=0,"observer transport socket");
    struct sockaddr_un addr={.sun_family=AF_UNIX};
    require(strlen(socket_path)<sizeof addr.sun_path,"observer socket path");
    strcpy(addr.sun_path,socket_path);
    require(!connect(fd,(struct sockaddr *)&addr,sizeof addr),"connect to flowloomd");
    datagram(fd,"{\"abi\":1,\"event\":\"health\",\"observer_pid\":4242,\"dropped\":0,"
                "\"packets\":2,\"up_bytes\":40,\"down_bytes\":40}");
    char hex[2*sizeof flow->data];
    for(size_t i=0;i<strlen(payload);i++)
        snprintf(hex+2*i,3,"%02x",(unsigned char)flow->data[i]);
    char base[256],json[640];
    snprintf(base,sizeof base,"{\"abi\":1,\"client\":\"" CLIENT "\",\"dst\":\"%s"
             "\",\"proto\":\"tcp\",\"sport\":%u,\"port\":80,\"cookie\":%u,\"born\":99",
             target,flow->sport,flow->sport);
    snprintf(json,sizeof json,"%s,\"event\":\"fragment\",\"offset\":0,\"ordinal\":1,"
             "\"fragment\":\"%s\"}",base,hex);
    datagram(fd,json);
    snprintf(json,sizeof json,"%s,\"event\":\"final\",\"issued\":1,\"flags\":3,"
             "\"up_bytes\":%zu,\"down_bytes\":%zu}",base,strlen(payload),sizeof response-1);
    datagram(fd,json);
    close(fd);
}

static void run(const char *action,int input)
{
    pid_t pid=fork();
    require(pid>=0,"fork controller");
    if(pid==0){
        if(input>=0&&dup2(input,STDIN_FILENO)<0)_exit(126);
        execl(controller,controller,action,config,(char *)NULL);
        _exit(127);
    }
    int status;
    require(waitpid(pid,&status,0)==pid&&WIFEXITED(status)&&WEXITSTATUS(status)==0,action);
}

static void consume(const char *path,int missing)
{
    int fd=open(path,O_RDONLY|O_CLOEXEC|O_NOFOLLOW);
    if(missing){
        require(fd<0&&errno==ENOENT,"missing snapshot");
        fd=open("/dev/null",O_RDONLY|O_CLOEXEC);
    }
    require(fd>=0,"open learning snapshot");
    run("learn",fd);
    close(fd);
    run("tick",-1);
}

static void wait_for_snapshot(const char *path,const char *saved)
{
    for(int i=0;i<200;i++){
        FILE *f=fopen(path,"r");
        if(f){
            char row[256];
            if(fgets(row,sizeof row,f)){
                int ttl=0;
                require(sscanf(row,CLIENT " " DESTINATION " tcp 80 1001 %d",&ttl)==1&&
                        ttl>0&&ttl<=60&&fgetc(f)==EOF,"real GitHub service lease");
                fclose(f);
                FILE *copy=fopen(saved,"w");
                require(copy&&fputs(row,copy)>=0&&fclose(copy)==0,"copy daemon snapshot");
                printf("flowloomd published %s",row);
                return;
            }
            fclose(f);
        }
        usleep(50000);
    }
    require(0,"daemon learning timeout");
}

/* records.json is atomically published before learn.txt. Read the one row
   available before opening further connections. Match the actual source
   port as well as the evidence and both traffic directions. */
static void verify_observation(const char *path,unsigned sport)
{
    char row[2048],port[32];
    FILE *f=fopen(path,"r");
    require(f&&fgets(row,sizeof row,f)&&fgetc(f)==EOF,"TCX record");
    fclose(f);
    snprintf(port,sizeof port,"\"sport\":%u,",sport);
    require(strstr(row,"\"client\":\"" CLIENT "\"")&&strstr(row,port)&&
            strstr(row,"\"dst\":\"" DESTINATION "\"")&&
            strstr(row,"\"proto\":\"tcp\"")&&strstr(row,"\"port\":80,")&&
            strstr(row,"\"host\":\"api.github.com\"")&&strstr(row,"\"id\":1001,")&&
            strstr(row,"\"evidence\":\"http_host\"")&&!strstr(row,"},{"),
            "TCX evidence for initial connection");
    const char *up=strstr(row,"\"up_bytes\":\""),*down=strstr(row,"\"down_bytes\":\"");
    unsigned long long sent=0,received=0;
    require(up&&down&&sscanf(up,"\"up_bytes\":\"%llu",&sent)==1&&
            sscanf(down,"\"down_bytes\":\"%llu",&received)==1&&
            sent>=sizeof request-1&&received>=sizeof response-1,"bidirectional TCX counters");
    printf("TCX observed HTTP Host api.github.com on source port %u, up=%llu down=%llu\n",
           sport,sent,received);
}

static void game_routes(int peer, const char *source, const char *snapshot, int tcx)
{
    static const struct { const char *ip,*http; int id,wan; } cases[]={
        {"192.0.2.11","GET / HTTP/1.1\r\nHost: store.steampowered.com\r\n\r\n",1039,1},
        {"192.0.2.12","GET / HTTP/1.1\r\nHost: dl.steam.clngaa.com\r\n\r\n",5001,2},
        {"192.0.2.13","GET / HTTP/1.1\r\nHost: ptlogin2.wegame.com.cn\r\n\r\n",3342,1},
        {"192.0.2.14","GET / HTTP/1.1\r\nHost: dir-update.wegame.com.cn\r\n\r\n",5002,2}
    };
    enum { count=sizeof cases/sizeof cases[0] };
    struct connection first[count];
    int sockets[count];
    for(int i=0;i<count;i++){
        target=cases[i].ip;
        payload=cases[i].http;
        sockets[i]=listener=tcp_socket(peer,target,80);
        require(!listen(listener,8),"game HTTP listener");
        first[i]=establish(CLIENT,1);
        if(!tcx)observe(first+i,source);
    }
    unsigned seen=0;
    for(int i=0;i<200;i++){
        FILE *f=fopen(snapshot,"r");
        if(f){
            char row[256],ip[16];
            int id,ttl;
            seen=0;
            while(fgets(row,sizeof row,f)){
                if(sscanf(row,CLIENT " %15s tcp 80 %d %d",ip,&id,&ttl)!=3||ttl<=0)continue;
                for(int k=0;k<count;k++)if(!strcmp(ip,cases[k].ip)&&id==cases[k].id)seen|=1u<<k;
            }
            fclose(f);
            if(seen==(1u<<count)-1u)break;
        }
        usleep(50000);
    }
    require(seen==(1u<<count)-1u,"Steam and WeGame leases");
    consume(snapshot,0);
    for(int i=0;i<count;i++){
        listener=sockets[i];
        target=cases[i].ip;
        payload=cases[i].http;
        printf("Game service %d: ",cases[i].id);
        finish(establish(CLIENT,cases[i].wan));
        keep_alive(first+i);
        finish(first[i]);
        close(listener);
    }
    puts("Steam and WeGame ordinary traffic WAN1, downloads WAN2, existing flows preserved");
}

int main(int argc,char **argv)
{
    if(argc!=7||(strcmp(argv[6],"fixture")&&strcmp(argv[6],"tcx")))return 2;
    alarm(30);
    controller=argv[1];
    config=argv[2];
    const char *source=argv[3],*snapshot=argv[4],*copy=argv[5];
    int real_observer=!strcmp(argv[6],"tcx");
    router=open("/proc/self/ns/net",O_RDONLY|O_CLOEXEC);
    client=open("/var/run/netns/fl_client",O_RDONLY|O_CLOEXEC);
    int peer=open("/var/run/netns/fl_peer",O_RDONLY|O_CLOEXEC);
    require(router>=0&&client>=0&&peer>=0,"open isolated namespace handles");
    listener=tcp_socket(peer,DESTINATION,80);
    require(!listen(listener,8),"listen HTTP peer");

    struct connection initial=establish(CLIENT,1);
    if(!real_observer)observe(&initial,source);
    wait_for_snapshot(snapshot,copy);
    if(real_observer)verify_observation(source,initial.sport);
    consume(snapshot,0);
    keep_alive(&initial);
    struct connection learned=establish(CLIENT,2);
    finish(establish(OTHER,1));

    struct timespec old[2]={{.tv_sec=1},{.tv_sec=1}};
    require(!utimensat(AT_FDCWD,copy,old,0),"age daemon snapshot");
    consume(copy,0);
    finish(establish(CLIENT,1));
    keep_alive(&learned);

    require(!utimensat(AT_FDCWD,copy,NULL,0),"fresh daemon snapshot");
    consume(copy,0);
    finish(establish(CLIENT,2));
    require(!unlink(copy),"remove snapshot");
    consume(copy,1);
    finish(establish(CLIENT,1));
    keep_alive(&initial);
    keep_alive(&learned);
    finish(initial);
    finish(learned);
    close(listener);
    game_routes(peer,source,snapshot,real_observer);
    puts("TCP learning passed: daemon snapshot, client isolation, stale/missing revocation, keep-alive");
    return 0;
}
