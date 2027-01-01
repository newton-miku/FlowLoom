CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic
PYTHON ?= python
LIBBPF_CFLAGS ?= $(shell pkg-config --cflags libbpf 2>/dev/null)
LIBBPF_LIBS ?= $(shell pkg-config --libs libbpf 2>/dev/null || echo -lbpf -lelf -lz)
BPF_CLANG ?= clang
BPF_TARGET ?= bpf
OBSERVER_BIN := flowloom-observer
BPF_OBJECT := observe.bpf.o
CACHE_TEST := build/cache_probe
OBSERVE_TEST := build/observe_logic_test
ifneq (,$(findstring mingw,$(shell $(CC) -dumpmachine)))
CACHE_TEST := $(CACHE_TEST).exe
OBSERVE_TEST := $(OBSERVE_TEST).exe
all: check
else
all: $(OBSERVER_BIN)
endif

$(OBSERVER_BIN): flowloom_observer.c abi.h interfaces.h event_abi.h delivery.h
	$(CC) $(CPPFLAGS) $(CFLAGS) $(LIBBPF_CFLAGS) flowloom_observer.c -o $@ $(LDFLAGS) $(LIBBPF_LIBS)

$(BPF_OBJECT): observe.bpf.c abi.h
	$(BPF_CLANG) -O2 -g -target $(BPF_TARGET) -ffreestanding -fno-stack-protector \
		-nostdinc -Wall -Werror -I. -c observe.bpf.c -o $@

bpf: $(BPF_OBJECT)

clean:
	$(RM) $(OBSERVER_BIN) $(BPF_OBJECT) $(CACHE_TEST) $(OBSERVE_TEST)

check:
	@$(PYTHON) -B -c "import ast; from pathlib import Path; p=Path('observe.bpf.c').read_text(); assert 'tcx/ingress' in p and 'tcx/egress' in p; [ast.parse(t.read_text(encoding='utf-8')) for t in Path('../tests/observer').glob('*.py')]"

$(CACHE_TEST): ../tests/observer/cache_probe.c abi.h delivery.h
	@$(PYTHON) -B -c "from pathlib import Path; Path('build').mkdir(exist_ok=True)"
	$(CC) $(CPPFLAGS) $(CFLAGS) -I. $< -o $@ $(LDFLAGS)

$(OBSERVE_TEST): ../tests/observer/observe_logic_test.c abi.h
	@$(PYTHON) -B -c "from pathlib import Path; Path('build').mkdir(exist_ok=True)"
	$(CC) $(CPPFLAGS) $(CFLAGS) -I. $< -o $@ $(LDFLAGS)

test-cache: $(CACHE_TEST) $(OBSERVE_TEST)
	./$(CACHE_TEST)
	./$(OBSERVE_TEST)
	$(PYTHON) -B ../tests/observer/startup_wait.py

test-netns: all bpf
	$(MAKE) -C ../app all
	$(MAKE) -C ../engine build/services.flr
	$(PYTHON) -B ../tests/observer/netns.py

.PHONY: all bpf check clean test-cache test-netns
