CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic
all:
	@echo "observer requires a target BPF compiler and Linux headers"
check:
	@grep -q 'tcx/ingress' observe.bpf.c
.PHONY: all check
