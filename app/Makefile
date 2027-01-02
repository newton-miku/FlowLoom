CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror
CPPFLAGS += -I../engine/include -I../observer
PYTHON ?= python
ENGINE_SRC := ../engine/src/flowloom_engine.c ../engine/src/flowloom_fl.c ../engine/src/didx.c ../engine/src/didx_file.c
CC_MACHINE := $(shell $(CC) -dumpmachine)
IS_MINGW := $(findstring mingw,$(CC_MACHINE))
ifneq (,$(findstring mingw,$(shell $(CC) -dumpmachine)))
LDLIBS += -lws2_32
EXE := .exe
endif

all: flowloomd$(EXE)

flowloomd$(EXE): flowloomd.c events.h l0.h history.h history_query.h records_page.h http_diag.h \
                  trace_diag.h trace_row.h trace_fields.h trace_http.h udp_trace.h \
                  ../observer/event_abi.h ../observer/abi.h ../observer/interfaces.h $(ENGINE_SRC) $(wildcard ../engine/include/*.h)
	$(CC) $(CPPFLAGS) $(CFLAGS) flowloomd.c $(ENGINE_SRC) $(LDFLAGS) -o $@ $(LDLIBS)

test: all
	$(PYTHON) -B tests/replay.py ./flowloomd$(EXE)
	$(PYTHON) -B tests/tailscale_replay.py ./flowloomd$(EXE)
	$(PYTHON) -B tests/catalog_replay.py ./flowloomd$(EXE)
	$(PYTHON) -B tests/tls_endpoints.py ./flowloomd$(EXE)
	$(PYTHON) -B tests/rules_reload.py ./flowloomd$(EXE)
	$(if $(IS_MINGW),@echo "Linux AF_UNIX socket test skipped on MinGW",@$(PYTHON) -B tests/socket_integration.py ./flowloomd)
	$(if $(IS_MINGW),@echo "Linux paging test skipped on MinGW",@$(PYTHON) -B tests/pages.py ./flowloomd)
	$(if $(IS_MINGW),,@$(MAKE) test-history-bounds)
	$(if $(IS_MINGW),@echo "Linux history test skipped on MinGW",@$(PYTHON) -B tests/history.py ./flowloomd)
	$(if $(IS_MINGW),@echo "Linux HTTP diagnostics test skipped on MinGW",@$(PYTHON) -B tests/http_diag.py ./flowloomd)
	$(if $(IS_MINGW),@echo "Linux trace test skipped on MinGW",@$(PYTHON) -B tests/trace_diag.py ./flowloomd)
	$(if $(IS_MINGW),@echo "Linux UDP sampler test skipped on MinGW",@$(PYTHON) -B tests/udp_trace.py)

test-history-bounds:
	@mkdir -p ../build
	$(CC) $(CPPFLAGS) $(CFLAGS) tests/history_bounds.c $(ENGINE_SRC) $(LDFLAGS) -o ../build/history_bounds $(LDLIBS)
	../build/history_bounds

test-socket: all
	$(if $(IS_MINGW),@echo "Linux AF_UNIX socket test skipped on MinGW",@$(PYTHON) -B tests/socket_integration.py ./flowloomd)

clean:
	$(RM) flowloomd$(EXE) ../build/history_bounds
.PHONY: all test test-socket test-history-bounds clean
