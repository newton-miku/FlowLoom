# SPDX-License-Identifier: GPL-2.0-only
CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror

HELPERS := build/tcp-learning build/udp-probe

all: $(HELPERS)

build:
	mkdir -p $@

build/tcp-learning: tcp_learning.c Makefile | build
	$(CC) $(CPPFLAGS) $(CFLAGS) $< $(LDFLAGS) -o $@

build/udp-probe: udp_probe.c Makefile | build
	$(CC) $(CPPFLAGS) $(CFLAGS) $< $(LDFLAGS) -o $@

clean:
	$(RM) $(HELPERS)

.PHONY: all clean
