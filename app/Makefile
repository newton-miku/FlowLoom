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

flowloomd$(EXE): flowloomd.c events.h l0.h records_page.h http_diag.h ../observer/event_abi.h ../observer/abi.h ../observer/interfaces.h $(ENGINE_SRC) $(wildcard ../engine/include/*.h)
	$(CC) $(CPPFLAGS) $(CFLAGS) flowloomd.c $(ENGINE_SRC) $(LDFLAGS) -o $@ $(LDLIBS)

test: all
	$(PYTHON) -B tests/replay.py ./flowloomd$(EXE)
	$(PYTHON) -B tests/tailscale_replay.py ./flowloomd$(EXE)
	$(PYTHON) -B tests/catalog_replay.py ./flowloomd$(EXE)
	$(PYTHON) -B tests/rules_reload.py ./flowloomd$(EXE)
	$(if $(IS_MINGW),@echo "Linux AF_UNIX socket test skipped on MinGW",@$(PYTHON) -B tests/socket_integration.py ./flowloomd)
	$(if $(IS_MINGW),@echo "Linux paging test skipped on MinGW",@$(PYTHON) -B tests/pages.py ./flowloomd)
	$(if $(IS_MINGW),@echo "Linux HTTP diagnostics test skipped on MinGW",@$(PYTHON) -B tests/http_diag.py ./flowloomd)

test-socket: all
	$(if $(IS_MINGW),@echo "Linux AF_UNIX socket test skipped on MinGW",@$(PYTHON) -B tests/socket_integration.py ./flowloomd)

clean:
	$(RM) flowloomd$(EXE)
.PHONY: all test test-socket clean
