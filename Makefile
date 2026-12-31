CC ?= cc
CFLAGS ?= -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror

all: core policy

core: engine app observer

engine:
	$(MAKE) -C engine all

policy:
	$(MAKE) -C policy all

app:
	$(MAKE) -C app all

observer:
	$(MAKE) -C observer check

test: test-core test-policy

test-core: engine app observer
	$(MAKE) -C engine test
	$(MAKE) -C observer check

test-policy: policy
	./policy/flowloom-policy check examples/policy.conf
	./policy/flowloom-policy plan examples/policy.conf

clean:
	$(MAKE) -C engine clean
	$(MAKE) -C policy clean
	$(MAKE) -C app clean

.PHONY: all core engine policy app observer test test-core test-policy clean
