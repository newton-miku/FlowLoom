#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Exercise the hook expanded by make or extracted from the actual IPK.
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
cat >"$work/hook"
grep -Fq '"${IPKG_INSTROOT:-}"' "$work/hook"
grep -Fq '/etc/init.d/flowloom-policy stop' "$work/hook"
grep -Fq '/var/run/flowloom-policy/state' "$work/hook"
sed -e "s|/etc/init.d/flowloom-policy|$work/init|g" \
    -e "s|/var/run/flowloom-policy/state|$work/state|g" "$work/hook" >"$work/test"
sh -n "$work/test"
cat >"$work/init" <<'EOF'
#!/bin/sh
echo "$*" >>"$TRACE"
[ "$1" = stop ] && [ "${FAIL_STOP:-0}" = 0 ]
EOF
chmod 700 "$work/init"
export TRACE="$work/trace"
unset IPKG_INSTROOT
sh "$work/test"
test ! -e "$TRACE"
echo active=1 >"$work/state"
IPKG_INSTROOT="$work/image" sh "$work/test"
test ! -e "$TRACE"
if FAIL_STOP=1 sh "$work/test"; then
    echo 'Failed policy stop did not propagate to prerm' >&2
    exit 1
fi
test "$(cat "$TRACE")" = stop
echo active=0 >"$work/state"
PKG_UPGRADE=1 sh "$work/test"
test "$(wc -l <"$TRACE")" -eq 2
echo 'Policy prerm propagated cleanup failure and skipped offline image roots'
