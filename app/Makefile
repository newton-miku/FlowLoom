CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror
CPPFLAGS += -I../engine/include -I../observer
PYTHON ?= python
ENGINE_SRC := ../engine/src/flowloom_engine.c ../engine/src/flowloom_fl.c ../engine/src/didx.c ../engine/src/didx_file.c
ifneq (,$(findstring mingw,$(shell $(CC) -dumpmachine)))
LDLIBS += -lws2_32
EXE := .exe
endif

all: flowloomd$(EXE)

flowloomd$(EXE): flowloomd.c events.h ../observer/event_abi.h ../observer/abi.h $(ENGINE_SRC) $(wildcard ../engine/include/*.h)
	$(CC) $(CPPFLAGS) $(CFLAGS) flowloomd.c $(ENGINE_SRC) $(LDFLAGS) -o $@ $(LDLIBS)

test: all
	$(PYTHON) -B tests/replay.py ./flowloomd$(EXE)

clean:
	$(RM) flowloomd$(EXE)
.PHONY: all test clean
