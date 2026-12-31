CC ?= cc
CFLAGS ?= -O2 -std=c11 -Wall -Wextra -Wpedantic -Werror
PREFIX ?= /usr
all: flowloom-policy
portable:
	sh ../tests/policy/portable-build.sh
flowloom-policy: flowloom_policy.c flowloom_policy_main.c flowloom_policy.h
	$(CC) $(CFLAGS) -o $@ flowloom_policy.c flowloom_policy_main.c
install: flowloom-policy
	install -d $(DESTDIR)$(PREFIX)/sbin
	install -m 0755 flowloom-policy $(DESTDIR)$(PREFIX)/sbin/
clean:
	rm -f flowloom-policy *.o

.PHONY: all portable install clean

