/* SPDX-License-Identifier: GPL-2.0-only
 * Isolated namespace test only. The synthetic peer reports the source
 * address after NAT so the client can verify the actual egress WAN.
 */
#include <arpa/inet.h>
#include <errno.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static struct sockaddr_in endpoint(const char *ip,unsigned port)
{
    struct sockaddr_in a={0};
    a.sin_family=AF_INET;
    a.sin_port=htons((unsigned short)port);
    if(inet_pton(AF_INET,ip,&a.sin_addr)!=1)exit(2);
    return a;
}

static int local_socket(const char *ip,unsigned port)
{
    int fd=socket(AF_INET,SOCK_DGRAM,0);
    struct sockaddr_in a=endpoint(ip,port);
    if(fd<0||bind(fd,(struct sockaddr *)&a,sizeof a)){
        perror("bind UDP probe");
        exit(1);
    }
    return fd;
}

static int peer(void)
{
    int fd=local_socket("192.0.2.10",4443);
    struct sockaddr_in first=endpoint("198.51.100.1",0);
    struct sockaddr_in second=endpoint("203.0.113.1",0);
    puts("ready");fflush(stdout);
    for(;;){
        unsigned char value;
        struct sockaddr_in from;
        socklen_t len=sizeof from;
        if(recvfrom(fd,&value,sizeof value,0,(struct sockaddr *)&from,&len)!=1)return 1;
        value=from.sin_addr.s_addr==first.sin_addr.s_addr?1:
              from.sin_addr.s_addr==second.sin_addr.s_addr?2:0;
        if(sendto(fd,&value,sizeof value,0,(struct sockaddr *)&from,len)!=1)return 1;
    }
}

static int exchange(unsigned port)
{
    int fd=local_socket("192.0.2.130",port);
    struct sockaddr_in to=endpoint("192.0.2.10",4443);
    struct pollfd pending={fd,POLLIN,0};
    unsigned char value=0;
    if(connect(fd,(struct sockaddr *)&to,sizeof to)||send(fd,&value,1,0)!=1||
       poll(&pending,1,2500)!=1||recv(fd,&value,1,0)!=1||value<1||value>2){
        fprintf(stderr,"UDP flow from port %u had no valid reply\n",port);
        exit(1);
    }
    close(fd);
    return value;
}

int main(int argc,char **argv)
{
    if(argc==2&&!strcmp(argv[1],"peer"))return peer();
    if(argc==2&&!strcmp(argv[1],"balance")){
        int first=0;
        for(unsigned i=0;i<1024;i++)first+=exchange(45000+i)==1;
        printf("1:3 distribution across 1024 new UDP flows: WAN1=%d WAN2=%d\n",first,1024-first);
        return first>=154&&first<=358?0:1;
    }
    if(argc!=3)return 2;
    int wan=exchange((unsigned)atoi(argv[1]));
    printf("UDP source port %s reached WAN%d\n",argv[1],wan);
    return wan==atoi(argv[2])?0:1;
}
