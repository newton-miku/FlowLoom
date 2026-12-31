#!/bin/sh
# Compile the policy controller with the feature set used by musl/OpenWrt.
# A musl cross compiler is optional locally. CI can install musl-tools and set
# CC=musl-gcc to turn this into a real libc check.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
CC=${CC:-cc}
OUT=${TMPDIR:-/tmp}/flowloom-policy-portable-$$
trap 'rm -f "$OUT"' EXIT INT TERM

"$CC" -std=c11 -O2 -D_FILE_OFFSET_BITS=64 -D_POSIX_C_SOURCE=200809L \
  -Wall -Wextra -Wpedantic -Werror \
  "$ROOT/policy/flowloom_policy.c" "$ROOT/policy/flowloom_policy_main.c" \
  ${LDFLAGS:-} -o "$OUT"
"$OUT" check "$ROOT/policy/example.conf" >/dev/null
"$OUT" ip "$ROOT/policy/example.conf" | grep -F 'ip rule add fwmark' >/dev/null
echo 'policy portable build passed'
