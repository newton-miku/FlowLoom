CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Werror -Wpedantic
CPPFLAGS ?= -Iinclude
all: tests/engine_test tests/fl_test

tests/engine_test: src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/engine_test.c include/flowloom_engine.h include/flowloom_fl.h include/didx.h include/didx_file.h
	$(CC) $(CFLAGS) $(CPPFLAGS) src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/engine_test.c -o $@

tests/fl_test: src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/fl_test.c include/flowloom_engine.h include/flowloom_fl.h include/didx.h include/didx_file.h
	$(CC) $(CFLAGS) $(CPPFLAGS) src/flowloom_engine.c src/flowloom_fl.c src/didx.c src/didx_file.c tests/fl_test.c -o $@

test: all
	./tests/engine_test
	./tests/fl_test

clean:
	$(RM) tests/engine_test tests/fl_test
.PHONY: all test clean

