#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Source the exact rc.common entry points with an isolated procd recorder.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
PKG=$ROOT/openwrt/root
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
trap 'exit 1' HUP INT TERM
export TRACE="$T/trace"
fail() { echo "init test: $*" >&2; cat "$TRACE" >&2; exit 1; }
expect() { grep -Fx -- "$1" "$TRACE" >/dev/null || fail "missing $1"; }
procd_open_instance() { echo "instance=$1" >>"$TRACE"; }
procd_set_param() {
    if [ "$1" = command ]; then
        shift
        ( IFS='|'; echo "$*" ) >>"$TRACE"
    fi
}
procd_close_instance() { :; }

(
    . "$PKG/etc/init.d/flowloom"
    CONFIG="$T/settings"
    RUNDIR="$T/private state"
    SBIN="$T/sbin"
    OBJECT="$T/observe.bpf.o"
    RULES="$T/services.flr"
    mkdir -p "$SBIN"
    cp "$PKG/etc/config/flowloom.settings" "$CONFIG"
    : >"$TRACE"
    : >"$OBJECT"
    for name in flowloomd flowloom-observer; do
        echo '#!/bin/sh' >"$SBIN/$name"
        chmod +x "$SBIN/$name"
    done
    start_service
    expect "instance=daemon"
    expect "$SBIN/flowloomd|--interface|br-lan|--profile|small|--mode|observe|--rules|$RULES|--state-dir|$RUNDIR"
    expect "instance=observer"
    expect "$SBIN/flowloom-observer|--object|$OBJECT|--interface|br-lan|--socket|$RUNDIR/events.sock|--profile|small|--mode|observe"
    case "$(uname -s)" in Linux) [ "$(stat -c %a "$RUNDIR")" = 700 ] || fail permissions ;; esac
    cp "$SBIN/flowloomd" "$SBIN/flowloom-policy"
    chmod +x "$SBIN/flowloom-policy"
    for mode in observe count; do
        : >"$TRACE"
        printf '%s\n' enabled=true interface=lan.5 profile=tiny "mode=$mode" learning=true http=1 >"$CONFIG"
        start_service
        daemon="$SBIN/flowloomd|--interface|lan.5|--profile|tiny|--mode|$mode|--rules|$RULES|--state-dir|$RUNDIR"
        observer="$SBIN/flowloom-observer|--object|$OBJECT|--interface|lan.5|--socket|$RUNDIR/events.sock|--profile|tiny|--mode|$mode"
        if [ "$mode" = observe ]; then
            daemon="$daemon|--learning|--http"
            observer="$observer|--http"
        fi
        expect "$daemon|--policy"
        expect "$observer"
    done
    : >"$TRACE"
    for setting in 'interface=--rules' 'interface=br lan' 'interface=eth0/1' 'interface=0123456789abcdef' \
                   'interface=..' 'profile=maximum' 'mode=all'; do
        echo "$setting" >"$CONFIG"
        if start_service; then fail "accepted $setting"; fi
    done
    echo enabled=0 >"$CONFIG"
    start_service
    [ ! -s "$TRACE" ] || fail "unexpected process"
    echo enabled=1 >"$CONFIG"
    OBJECT="$T/missing"
    start_service
    expect "instance=daemon"
    if grep -q 'instance=observer' "$TRACE"; then fail "missing BPF object"; fi
)

(
    . "$PKG/etc/init.d/flowloom-policy"
    CONFIG="$T/policy.conf"
    BIN="$T/bin/policy"
    STATE="$T/active"
    AUTOSTART="$T/enabled"
    mkdir -p "$T/bin"
    cp "$PKG/etc/config/flowloom.policy" "$CONFIG"
    cp "$PKG/usr/libexec/flowloom/monitor" "$T/bin/monitor"
    MONITOR="$T/bin/monitor"
    cat >"$BIN" <<'EOF'
#!/bin/sh
echo "$*" >>"$TRACE"
case "$1" in
    apply) [ "${FAIL_APPLY:-0}" = 0 ] || exit 1; echo active=1 >"$FLOWLOOM_POLICY_STATE" ;;
    learn) cat >"$TRACE.learn" ;;
    stop) echo active=0 >"$FLOWLOOM_POLICY_STATE" ;;
esac
EOF
    # Complete exactly one monitor iteration without waiting five seconds.
    cat >"$T/bin/sleep" <<'EOF'
#!/bin/sh
[ "$1" = 5 ] || exit 2
echo active=0 >"$FLOWLOOM_POLICY_STATE"
EOF
    chmod +x "$BIN" "$MONITOR" "$T/bin/sleep"
    export FLOWLOOM_POLICY_CONFIG="$CONFIG" FLOWLOOM_POLICY_BIN="$BIN" FLOWLOOM_POLICY_STATE="$STATE"
    export FLOWLOOM_RUNDIR="$T" PATH="$T/bin:$PATH"
    : >"$TRACE"
    start_service
    stop_service
    [ ! -s "$TRACE" ] || fail "installation touched routing"
    : >"$AUTOSTART"
    export FAIL_APPLY=1
    if start_service; then fail "started monitor on failed apply"; fi
    if grep -q 'instance=' "$TRACE"; then fail "monitor escaped failed apply"; fi
    unset FAIL_APPLY
    : >"$TRACE"
    start_service
    expect "apply $CONFIG"
    expect "instance=monitor"
    expect "$MONITOR"
    : >"$TRACE"
    start_service
    expect "instance=monitor"
    if grep -q '^apply ' "$TRACE"; then fail "double apply"; fi
    stop_service monitor
    if grep -q '^stop' "$TRACE"; then fail "double stop"; fi
    echo '192.0.2.1 198.51.100.2 tcp 443 1001 10' >"$T/learn.txt"
    "$MONITOR"
    expect "learn $CONFIG"
    expect "tick $CONFIG"
    cmp "$T/learn.txt" "$TRACE.learn"
    mv "$T/learn.txt" "$T/gone"
    echo active=1 >"$STATE"
    "$MONITOR"
    [ ! -s "$TRACE.learn" ] || fail "missing lease file was not revoked"
    echo active=1 >"$STATE"
    stop_service
    expect stop
    : >"$TRACE"
    "$MONITOR"
    [ ! -s "$TRACE" ] || fail "inactive monitor called policy"
)
echo 'OpenWrt init, mode and optional policy lifecycle checks passed'
