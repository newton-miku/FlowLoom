CC ?= cc
PYTHON ?= python
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Werror -Wpedantic
CPPFLAGS ?= -Iinclude
RULE_IMAGE ?= build/services.flr

all: tests/engine_test tests/fl_test tests/prefix_test tests/signature_test

build/services.flr: rules/services.json tools/rulec.py tools/index.py
	$(PYTHON) -B tools/rulec.py rules/services.json $@

tests/engine_test: src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/engine_test.c include/flowloom_engine.h include/flowloom_fl.h include/didx.h include/didx_file.h
	$(CC) $(CFLAGS) $(CPPFLAGS) src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/engine_test.c -o $@

tests/fl_test: src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/fl_test.c include/flowloom_engine.h include/flowloom_fl.h include/didx.h include/didx_file.h
	$(CC) $(CFLAGS) $(CPPFLAGS) src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/fl_test.c -o $@

tests/prefix_test: src/flowloom_engine.c src/didx.c tests/prefix_test.c include/flowloom_engine.h include/didx.h
	$(CC) $(CFLAGS) $(CPPFLAGS) src/flowloom_engine.c src/didx.c tests/prefix_test.c -o $@

tests/signature_test: src/flowloom_signature.c tests/signature_test.c include/flowloom_signature.h
	$(CC) $(CFLAGS) $(CPPFLAGS) src/flowloom_signature.c tests/signature_test.c -o $@

test: build/services.flr all
	./tests/engine_test
	./tests/fl_test $(RULE_IMAGE)
	./tests/prefix_test
	./tests/signature_test

clean:
	$(RM) tests/engine_test tests/fl_test tests/prefix_test tests/signature_test
.PHONY: all test clean
