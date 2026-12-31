CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror
all: flowloomd
flowloomd: flowloomd.c
	$(CC) $(CFLAGS) $< -o $@
clean:
	$(RM) flowloomd
.PHONY: all clean
