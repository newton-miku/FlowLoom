CC ?= cc
PYTHON ?= python3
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

test: test-core test-policy test-coverage

test-coverage:
	$(PYTHON) -I -B tests/coverage_report_test.py -v

test-core: engine app observer
	$(MAKE) -C engine test
	$(MAKE) -C app test

test-policy: policy
	./policy/flowloom-policy check examples/policy.conf
	./policy/flowloom-policy plan examples/policy.conf
	./policy/flowloom-policy check policy/example.conf
	./policy/flowloom-policy check openwrt/root/etc/config/flowloom.policy

clean:
	$(MAKE) -C engine clean
	$(MAKE) -C policy clean
	$(MAKE) -C app clean
	$(MAKE) -C observer clean

.PHONY: all core engine policy app observer test test-core test-policy test-coverage clean
