CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror

all: engine policy app

engine:
	$(MAKE) -C engine all

policy:
	$(MAKE) -C policy all

app:
	$(MAKE) -C app all

test: engine policy app
	$(MAKE) -C engine test
	./policy/flowloom-policy check examples/policy.conf
	./policy/flowloom-policy plan examples/policy.conf
	$(MAKE) -C observer check

clean:
	$(MAKE) -C engine clean
	$(MAKE) -C policy clean
	$(MAKE) -C app clean

.PHONY: all engine policy app test clean
