#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Source the exact rc.common entry points with an isolated procd recorder.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
sh "$ROOT/tests/openwrt/interfaces.sh"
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
procd_running() {
    [ "$*" = "flowloom-policy monitor" ] && [ "${MONITOR_RUNNING:-1}" = 1 ]
}

(
    . "$PKG/etc/init.d/flowloom"
    CONFIG="$T/settings"
    RUNDIR="$T/private state"
    SBIN="$T/sbin"
    OBJECT="$T/observe.bpf.o"
    RULES="$T/services.flr"
    mkdir -p "$SBIN"
    cp "$PKG/etc/config/flowloom.settings" "$CONFIG"
    INTERFACES="$T/interfaces"
    cp "$PKG/usr/libexec/flowloom/interfaces" "$INTERFACES"
    chmod +x "$INTERFACES"
    export FLOWLOOM_NET="$T/net" FLOWLOOM_PROC_NET="$T/proc" PATH="$SBIN:$PATH"
    for name in uci ubus ip; do echo '#!/bin/sh' >"$SBIN/$name"; chmod +x "$SBIN/$name"; done
    echo 'echo "network.lan.device=br-lan"' >>"$SBIN/uci"
    for name in br-lan lan.5 br-iot; do
        mkdir -p "$T/net/$name"
        echo 1 >"$T/net/$name/type"
        echo up >"$T/net/$name/operstate"
    done
    echo 11 >"$T/net/br-lan/ifindex"
    echo 12 >"$T/net/lan.5/ifindex"
    echo 13 >"$T/net/br-iot/ifindex"
    : >"$TRACE"
    : >"$OBJECT"
    for name in flowloomd flowloom-observer flowloom-wan; do
        echo '#!/bin/sh' >"$SBIN/$name"
        chmod +x "$SBIN/$name"
    done
    # A fresh package is inert. Missing, empty and invalid enable values must
    # not launch either process.
    start_service
    [ ! -s "$TRACE" ] || fail "new install started"
    for value in missing '' 2 false; do
        : >"$TRACE"
        if [ "$value" = missing ]; then : >"$CONFIG";
        else printf 'enabled=%s\n' "$value" >"$CONFIG"; fi
        start_service
        [ ! -s "$TRACE" ] || fail "started with enabled=$value"
    done
    cp "$PKG/etc/config/flowloom.settings" "$CONFIG"
    printf 'enabled=1\ninterface=br-lan\nprofile=small\nmode=observe\nlearning=0\nhttp=0\n' >"$CONFIG"
    start_service
    expect "instance=daemon"
    expect "$SBIN/flowloomd|--interface|br-lan|--profile|small|--mode|observe|--rules|$RULES|--state-dir|$RUNDIR"
    expect "instance=wan"
    expect "$SBIN/flowloom-wan|--run|$RUNDIR"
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
    printf 'enabled=1\ninterface=br-lan,br-iot\n' >"$CONFIG"
    if start_service; then fail "allowed old core multiple interfaces"; fi
    echo 'echo "network.lan2.device=br-iot"' >>"$SBIN/uci"
    echo "echo '{\"max_interfaces\":4,\"max\":512}'" >>"$SBIN/flowloomd"
    for value in missing auto 1024 invalid; do
        : >"$TRACE"
        printf 'enabled=1\ninterface=\nlearning=1\nhttp=1\n' >"$CONFIG"
        if [ "$value" != missing ]; then echo "detail_rows=$value" >>"$CONFIG"; fi
        case "$value" in invalid|missing) value=256 ;; esac
        start_service
        expect "$SBIN/flowloomd|--interface|br-iot,br-lan|--profile|small|--mode|observe|--rules|$RULES|--state-dir|$RUNDIR|--detail-rows|$value|--http|--policy"
        expect "$SBIN/flowloom-observer|--object|$OBJECT|--interface|br-iot,br-lan|--socket|$RUNDIR/events.sock|--profile|small|--mode|observe|--http"
    done
    : >"$TRACE"
    for setting in 'interface=--rules' 'interface=br lan' 'interface=eth0/1' 'interface=0123456789abcdef' \
                   'interface=..' 'interface=auto' 'interface=br-lan,br-lan' 'profile=maximum' 'mode=all'; do
        printf 'enabled=1\n%s\n' "$setting" >"$CONFIG"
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
    learn)
        cat >"$TRACE.learn"
        if [ -f "$TRACE.probe" ]; then : >"$TRACE.next-learn"; fi
        if [ "${STOP_DURING_LEARN:-0}" = 1 ]; then rm -f "$FLOWLOOM_POLICY_STATE"; fi
        if [ "${FAIL_LEARN:-0}" = 1 ]; then exit 1; fi
        if [ "${FAIL_LEARN:-0}" = once ] && [ ! -e "$TRACE.learn.failed" ]; then
            : >"$TRACE.learn.failed"; exit 1
        fi
        ;;
    tick)
        if [ "${SLOW_PROBE:-0}" = 1 ]; then
            : >"$TRACE.probe"
            i=0
            while [ ! -f "$TRACE.next-learn" ] && [ "$i" -lt 80 ]; do
                /bin/sleep 0.05
                i=$((i+1))
            done
            if [ -e "$TRACE.next-learn" ]; then : >"$TRACE.probe-finished"; fi
        fi
        if [ "${FAIL_TICK:-0}" = 1 ]; then exit 1; fi
        if [ "${FAIL_TICK:-0}" = once ] && [ ! -e "$TRACE.tick.failed" ]; then
            : >"$TRACE.tick.failed"; exit 1
        fi
        ;;
    stop)
        if [ "${LOCK_ONCE:-0}" = 1 ] && [ ! -e "$TRACE.lock" ]; then
            : >"$TRACE.lock"
            echo 'flowloom-policy: policy lock unavailable or another operation in progress' >&2
            exit 1
        fi
        if [ "${FAIL_STOP:-0}" = 1 ]; then echo 'cleanup failed!' >&2; exit 1; fi
        rm -f "$FLOWLOOM_POLICY_STATE" ;;
esac
EOF
    # Complete a bounded number of monitor iterations without waiting five
    # seconds. The first call keeps the journal active to exercise recovery.
    cat >"$T/bin/sleep" <<'EOF'
#!/bin/sh
[ "$1" != 1 ] || exit 0
[ "$1" = 5 ] || exit 2
count=0
[ -r "$FLOWLOOM_SLEEP_COUNT" ] && read count <"$FLOWLOOM_SLEEP_COUNT"
count=$((count + 1))
echo "$count" >"$FLOWLOOM_SLEEP_COUNT"
if [ "${SLOW_PROBE:-0}" = 1 ] && [ "$count" = 1 ]; then
    i=0
    while [ ! -f "$TRACE.probe" ] && [ "$i" -lt 80 ]; do
        /bin/sleep 0.05
        i=$((i+1))
    done
fi
if [ "$count" -ge "${FLOWLOOM_SLEEP_STOP_AFTER:-1}" ]; then
    echo active=0 >"$FLOWLOOM_POLICY_STATE"
elif [ -f "$FLOWLOOM_RUNDIR/config.gone" ]; then
    mv "$FLOWLOOM_RUNDIR/config.gone" "$FLOWLOOM_POLICY_CONFIG"
elif [ -f "$FLOWLOOM_RUNDIR/bin.gone" ]; then
    mv "$FLOWLOOM_RUNDIR/bin.gone" "$FLOWLOOM_POLICY_BIN"
fi
EOF
    chmod +x "$BIN" "$MONITOR" "$T/bin/sleep"
    export FLOWLOOM_POLICY_CONFIG="$CONFIG" FLOWLOOM_POLICY_BIN="$BIN" FLOWLOOM_POLICY_STATE="$STATE"
    export FLOWLOOM_RUNDIR="$T" FLOWLOOM_SLEEP_COUNT="$T/sleep.count" PATH="$T/bin:$PATH"
    : >"$TRACE"
    start_service
    service_started
    stop_service
    [ ! -s "$TRACE" ] || fail "installation touched routing"
    : >"$AUTOSTART"
    export FAIL_APPLY=1
    if (start_service; echo submitted >>"$TRACE"); then fail "started monitor on failed apply"; fi
    if grep -q 'instance=' "$TRACE"; then fail "monitor escaped failed apply"; fi
    unset FAIL_APPLY
    : >"$TRACE"
    start_service
    if MONITOR_RUNNING=0 service_started 2>"$T/start.err"; then fail "accepted failed monitor"; fi
    expect stop
    [ ! -e "$STATE" ] || fail "new routes remained after failed monitor"
    grep -q 'monitor did not start' "$T/start.err" || fail "missing startup diagnostic"
    start_service
    service_started
    expect "apply $CONFIG"
    expect "instance=monitor"
    expect "$MONITOR"
    : >"$TRACE"
    start_service
    if MONITOR_RUNNING=0 service_started 2>"$T/start.err"; then fail "accepted failed monitor"; fi
    [ -e "$STATE" ] || fail "removed preexisting routes after failed monitor"
    expect "instance=monitor"
    if grep -q '^apply ' "$TRACE"; then fail "double apply"; fi
    if (stop_service monitor) 2>/dev/null; then fail "monitor stop bypassed an active journal"; fi
    if grep -q '^stop' "$TRACE"; then fail "double stop"; fi
    echo '192.0.2.1 198.51.100.2 tcp 443 1001 10' >"$T/learn.txt"
    FLOWLOOM_SLEEP_STOP_AFTER=1
    export FLOWLOOM_SLEEP_STOP_AFTER
    "$MONITOR"
    expect "learn $CONFIG"
    expect "tick $CONFIG"
    cmp "$T/learn.txt" "$TRACE.learn"
    mv "$T/learn.txt" "$T/gone"
    echo active=1 >"$STATE"
    "$MONITOR"
    [ ! -s "$TRACE.learn" ] || fail "missing lease file was not revoked"
    echo active=1 >"$STATE"
    rm -f "$FLOWLOOM_SLEEP_COUNT" "$TRACE.learn.failed" "$TRACE.tick.failed"
    : >"$TRACE"
    FLOWLOOM_SLEEP_STOP_AFTER=2 FAIL_LEARN=once FAIL_TICK=once "$MONITOR" 2>"$T/monitor.err"
    grep -q 'learn failed: .*tick failed:' "$T/monitor.err" || fail "missing monitor errors"
    grep -q 'recovered' "$T/monitor.err" || fail "missing monitor recovery"
    [ "$(grep -c '^learn ' "$TRACE")" = 2 ] || fail "no learn retry"
    [ "$(grep -c '^tick ' "$TRACE")" = 2 ] || fail "no tick retry"
    [ -e "$TRACE.learn.failed" ] || fail "learn did not fail once"
    [ -e "$TRACE.tick.failed" ] || fail "tick did not fail once"
    echo active=1 >"$STATE"
    : >"$TRACE"
    STOP_DURING_LEARN=1 "$MONITOR"
    if grep -q '^tick ' "$TRACE"; then fail "tick started after stop"; fi
    echo active=1 >"$STATE"
    rm -f "$FLOWLOOM_SLEEP_COUNT"
    : >"$TRACE"
    FLOWLOOM_SLEEP_STOP_AFTER=3 FAIL_LEARN=1 "$MONITOR" 2>"$T/monitor.err"
    [ "$(grep -c 'learn failed:' "$T/monitor.err")" = 1 ] || fail "repeated error logging"
    [ "$(grep -c '^tick ' "$TRACE")" = 3 ] || fail "learn failure blocked health updates"
    for file in config bin; do
        echo active=1 >"$STATE"
        : >"$TRACE"
        rm -f "$FLOWLOOM_SLEEP_COUNT"
        if [ "$file" = config ]; then mv "$CONFIG" "$T/config.gone"; else mv "$BIN" "$T/bin.gone"; fi
        FLOWLOOM_SLEEP_STOP_AFTER=3 "$MONITOR" 2>"$T/monitor.err"
        expect "learn $CONFIG"
        expect "tick $CONFIG"
        grep -q 'configuration unavailable' "$T/monitor.err" || fail "missing temporary file diagnostic"
        grep -q recovered "$T/monitor.err" || fail "file recovery not reported"
    done
    if [ "$(uname -s)" = Linux ]; then
        : >"$TRACE"
        echo active=1 >"$STATE"
        rm -f "$FLOWLOOM_SLEEP_COUNT"
        echo 'probe 1 198.51.100.3' >>"$CONFIG"
        FLOWLOOM_SLEEP_STOP_AFTER=2 SLOW_PROBE=1 "$MONITOR"
        [ -e "$TRACE.probe-finished" ] || fail "a slow health check blocked learning"
        [ "$(grep -c '^tick ' "$TRACE")" = 1 ] || fail "overlapping probes"
        [ "$(grep -c '^learn ' "$TRACE")" = 2 ] || fail "missing lease refresh during probe"
        for file in "$T"/monitor.??????; do
            [ ! -e "$file" ] || fail "monitor scratch file leaked"
        done
    fi
    echo active=1 >"$STATE"
    : >"$TRACE"
    if (export FAIL_STOP=1; stop_service; echo killed >>"$TRACE") 2>"$T/stop.err"; then
        fail "killed monitor after stop failed"
    fi
    grep -q 'cleanup failed!' "$T/stop.err" || fail "stop failure hidden"
    [ "$(grep -c '^stop$' "$TRACE")" = 1 ] || fail "retried a non-lock failure"
    : >"$TRACE"
    export LOCK_ONCE=1
    stop_service
    unset LOCK_ONCE
    [ "$(grep -c '^stop$' "$TRACE")" = 2 ] || fail "did not retry lock contention once"
    expect stop
    stop_service monitor
    echo active=0 >"$STATE"
    : >"$TRACE"
    stop_service
    expect stop
    [ ! -e "$STATE" ] || fail "inactive policy journal remained"
    : >"$TRACE"
    "$MONITOR"
    [ ! -s "$TRACE" ] || fail "inactive monitor called policy"
)
echo 'OpenWrt init, mode and optional policy lifecycle checks passed'
