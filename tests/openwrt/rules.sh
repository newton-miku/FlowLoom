#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Exercise transaction boundaries with OpenWrt jsonfilter. Signing and HTTPS
# are test doubles. No real procd service, network or signing key is used.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
trap 'exit 1' HUP INT TERM
export FLOWLOOM_RUNDIR="$t/run" FLOWLOOM_RULES_DIR="$t/store" FLOWLOOM_SHARE="$t/base" \
    FLOWLOOM_CORE_BIN="$t/bin/core" FLOWLOOM_CORE_INIT="$t/bin/init" \
    FLOWLOOM_RULES_INIT="$t/bin/timer" PATH="$t/bin:$PATH" TEST="$t"
mkdir "$t/bin" "$t/base" "$t/store" "$t/input"
cp "$ROOT/openwrt/root/usr/libexec/flowloom/rules" "$t/bin/rules"
echo 2 >"$t/base/services.flr"
echo 'builtin 0 0 -' >"$t/store/state"
echo mock >"$t/base/rules.pub"
echo 3 >"$t/input/image"
digest=$(sha256sum <"$t/input/image")
digest=${digest%% *}
mv "$t/input/image" "$t/input/$digest.flr"
echo "FLOWLOOM-FLR1 3 128 2 5 $digest" >"$t/input/manifest"
cp "$t/input/manifest" "$t/input/manifest.sig"
cat >"$t/bin/core" <<'EOF'
#!/bin/sh
[ "$1" = --check-rules ] || exit 1
read -r version <"$2"
printf '{"valid":true,"version":%s,"bytes":128,"services":2,"count":5}\n' "$version"
EOF
cat >"$t/bin/usign" <<'EOF'
#!/bin/sh
[ "$1 $2 $3 $5 $7" = "-V -q -p -m -x" ] && cmp -s "$6" "$8"
EOF
cat >"$t/bin/curl" <<'EOF'
#!/bin/sh
set -eu
[ "$1" = -q ]
for value do
    if [ "${previous:-}" = --output ]; then out=$value; fi
    previous=$value
done
case "$previous" in
    https://raw.githubusercontent.com/newton-miku/FlowLoom/main/rulesets/stable/*) ;;
    *) exit 1 ;;
esac
touch "$TEST/contacted"
cp "$TEST/input/${previous##*/}" "$out"
echo 200
EOF
cat >"$t/bin/fsync" <<'EOF'
#!/bin/sh
[ -e "$1" ] || exit 1
if [ "$1" = "$TEST/store/state.new" ] && [ -e "$TEST/fail-write" ]; then exit 1; fi
EOF
cat >"$t/bin/timer" <<'EOF'
#!/bin/sh
case "$1" in
    enable) exit 0 ;;
    start) [ ! -f "$TEST/no-timer" ] && touch "$TEST/timer" ;;
    running) test -e "$TEST/timer" ;;
    stop) rm -f "$TEST/timer" ;;
esac
EOF
echo '#!/bin/sh' >"$t/bin/init"
echo '[ "$*" = "running daemon" ]' >>"$t/bin/init"
cat >"$t/bin/ubus" <<'EOF'
#!/bin/sh
[ "$4 $5" = "service signal" ] || exit 1
if [ -e "$TEST/fail-signal" ]; then rm "$TEST/fail-signal"; exit 1; fi
read -r v <"$TEST/run/active.flr"
g=$(jsonfilter -e '@.rules.generation' <"$TEST/run/status.json")
printf '{"rules":{"version":%s,"generation":%s,"reload_error":""}}\n' "$v" "$((g+1))" >"$TEST/run/status.json"
EOF
chmod +x "$t"/bin/*
field() { rules status | jsonfilter -e "@.$1"; }
task() {
    [ "$(rules "$1" | jsonfilter -e '@.ok')" = true ]
    # Wait for the async worker to release its file description.
    flock -w 12 "$t/run/rules.lock" true
    [ "$(field result)" = "$2" ] || { rules status; exit 1; }
}
version() {
    [ "$(field version)" = "$1" ] && [ "$(cat "$t/run/active.flr")" = "$1" ] &&
        [ "$(jsonfilter -e '@.rules.version' <"$t/run/status.json")" = "$1" ]
}
rules prepare
echo '{"rules":{"version":2,"generation":1,"reload_error":""}}' >"$t/run/status.json"
version 2
[ "$(field updated_at)" = 0 ]
rules scheduled
[ ! -e "$t/contacted" ]
touch "$t/no-timer"
task auto_on error
[ "$(field auto)" = false ]
rm "$t/no-timer"
task auto_on success
[ "$(field auto_running)" = true ]
rm "$t/timer"
[ "$(field auto_running)" = false ] && [ "$(field result)" = error ] || exit 1
task auto_off success
[ "$(wc -w <"$t/store/state")" = 5 ] && [ ! -e "$t/contacted" ] || exit 1
task check success
[ "$(field available)" = true ]
version 2
echo changed >"$t/input/manifest.sig"
task apply error
version 2
cp "$t/input/manifest" "$t/input/manifest.sig"
touch "$t/fail-signal"
task apply error
version 2
[ ! -e "$t/fail-signal" ]
touch "$t/fail-write"
task apply error
version 2
rm "$t/fail-write"
[ "$(jsonfilter -e '@.rules.generation' <"$t/run/status.json")" = 4 ]
task apply success
version 3
stamp=$(field updated_at)
[ "$stamp" -gt 0 ]
task apply success
[ "$(field updated_at)" = "$stamp" ]
rules prepare
version 3
rm "$t/contacted"
task restore success
[ ! -e "$t/contacted" ]
version 2
echo 'OpenWrt rule scheduling, activation, rollback and fallback checks passed'
