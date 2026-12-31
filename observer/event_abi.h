/* SPDX-License-Identifier: GPL-2.0-only */
#ifndef FLOWLOOM_EVENT_ABI_H
#define FLOWLOOM_EVENT_ABI_H
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <limits.h>
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#endif
#include "abi.h"
/* Local, nonblocking AF_UNIX/SOCK_DGRAM. One ASCII JSON object per datagram,
 * optional trailing LF. Offline replay uses the same records separated by LF. */
#define FLOWLOOM_EVENT_ABI 1u
#define FLOWLOOM_EVENT_SOCKET "/var/run/flowloom/events.sock"
#define FLOWLOOM_EVENT_MAX_LINE 16384u
#define FLOWLOOM_EVENT_MAX_FRAGMENT 4096u
#define FLOWLOOM_EVENT_MAX_TEXT 255u
#define FLOWLOOM_EVENT_MAX_CLIENT 63u
#define FLOWLOOM_EVENT_MAX_DST 63u
/* Required identity fields are abi,event,client,dst,proto,sport,port,cookie,born.
 * Fragment adds offset,ordinal,fragment. Meter/final add up_bytes,down_bytes,
 * issued,flags. Health adds dropped,packets,up_bytes,down_bytes. */
#endif
