CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic
PYTHON ?= python
all:
	@echo "observer requires a target BPF compiler and Linux headers"
check:
	@$(PYTHON) -c "from pathlib import Path; p=Path('observe.bpf.c').read_text(); assert 'tcx/ingress' in p and 'tcx/egress' in p"
.PHONY: all check
