CC ?= cc
PYTHON ?= python3
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Werror -Wpedantic
CPPFLAGS ?= -Iinclude
RULE_IMAGE ?= build/services.flr

all: tests/engine_test tests/fl_test

build/services.flr: rules/services.json tools/rulec.py tools/domain_codec.py tools/domain_v1.proto
	$(PYTHON) -B tools/rulec.py rules/services.json $@

tests/engine_test: src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/engine_test.c include/flowloom_engine.h include/flowloom_fl.h include/didx.h include/didx_file.h
	$(CC) $(CFLAGS) $(CPPFLAGS) src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/engine_test.c -o $@

tests/fl_test: src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/fl_test.c include/flowloom_engine.h include/flowloom_fl.h include/didx.h include/didx_file.h
	$(CC) $(CFLAGS) $(CPPFLAGS) src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/fl_test.c -o $@

test: build/services.flr all
	./tests/engine_test
	./tests/fl_test $(RULE_IMAGE)

clean:
	$(RM) tests/engine_test tests/fl_test build/services.flr
.PHONY: all test clean
