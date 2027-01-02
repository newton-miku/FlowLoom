#!/bin/sh
# Root-only integration test. Every command that can touch networking runs in
# a dedicated network namespace. Runtime files are hidden by a mount namespace.
# Pass --tcx to run the real observer integration independently. Build with
# make -C policy && make -C app all && make -C tests/policy
# The TCX mode also needs make -C observer all bpf.
set -eu
case "$#:${1-}" in
    0:) mode=fixture ;;
    1:--tcx) mode=tcx ;;
    *) echo "usage: sh tests/policy/netns.sh [--tcx]" >&2; exit 2 ;;
esac
[ "$(id -u)" -eq 0 ] || { echo "policy netns test requires root" >&2; exit 77; }
for command_name in ip nft unshare mount grep; do
    command -v "$command_name" >/dev/null 2>&1 || { echo "missing test dependency: $command_name" >&2; exit 77; }
done
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
BIN=${FLOWLOOM_POLICY_BIN:-$ROOT/policy/flowloom-policy}
HELPERS=$ROOT/tests/policy/build
[ -x "$BIN" ] || { echo "build flowloom-policy first" >&2; exit 2; }
[ -x "$ROOT/app/flowloomd" ] || { echo "build flowloomd first with make -C app all" >&2; exit 2; }
[ -r "$ROOT/engine/build/services.flr" ] || { echo "missing service catalogue" >&2; exit 2; }
[ -x "$HELPERS/tcp-learning" ] || { echo "build policy test helpers first with make -C tests/policy" >&2; exit 2; }
if [ "$mode" = tcx ]; then
    [ -x "$ROOT/observer/flowloom-observer" ] || { echo "build observer/flowloom-observer first" >&2; exit 2; }
    [ -r "$ROOT/observer/observe.bpf.o" ] || { echo "build observer/observe.bpf.o first" >&2; exit 2; }
else
    command -v ping >/dev/null 2>&1 || { echo "missing test dependency: ping" >&2; exit 77; }
    [ -x "$HELPERS/udp-probe" ] || { echo "build policy test helpers first with make -C tests/policy" >&2; exit 2; }
fi
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
trap 'exit 1' HUP INT TERM
cat >"$TMP/policy.conf" <<'EOF'
lan lan 192.0.2.0/24
reserves 24 1000 9000
wan 1 a wan0 - 198.51.100.2 0.0.0.0/0 10 1
wan 2 b wan1 - 203.0.113.2 0.0.0.0/0 10 3
group dual balanced random 1:10:1 2:10:3
rule 4 * * tcp 443 dual
service 1001 dual
default dual
EOF
cat >"$TMP/in-netns.sh" <<'EOF'
#!/bin/sh
set -eu
BIN=$1; CFG=$2; ROOT=$3; mode=$4
trap 'exit 1' HUP INT TERM
RUN=/var/run/flowloom-policy
fail() { echo "policy netns test: $*" >&2; exit 1; }
# The controller reports rejected operations with exit 1. Missing programs,
# usage errors and crashes are test failures even on a negative test path.
assert_no() {
    name=$1
    shift
    rc=0
    "$@" 2>"$CFG.stderr" || rc=$?
    if [ "$rc" != 1 ]; then
        cat "$CFG.stderr" >&2
        fail "$name: expected rejection, exit $rc: $*"
    fi
    printf 'expected rejection passed: %s\n' "$name"
}
assert_no_table() {
    tables=$(nft list tables) || fail "could not inspect nftables"
    if printf '%s\n' "$tables" | grep -Fx 'table inet flowloom' >/dev/null; then
        fail "flowloom table remains after stop"
    fi
}
assert_no_rule() {
    line=$(ip -4 rule show priority "$1") || fail "cannot inspect rule $1"
    [ -z "$line" ] || fail "unexpected rule $1"
}
assert_no_rule_match() {
    line=$(ip -4 rule show priority "$1") || fail "cannot inspect rule $1"
    case "$line" in *"$2"*) fail "unexpected rule $1 $2" ;; esac
}
assert_rule() {
    line=$(ip -4 rule show priority "$1") || fail "cannot inspect rule $1"
    case "$line" in *"$2"*) ;; *) fail "missing rule $1 $2" ;; esac
}
assert_no_lease() {
    ruleset=$(nft list table inet flowloom) || fail "cannot inspect learned rules"
    case "$ruleset" in *"$1"*) fail "unexpected learned rule $1" ;; esac
}
# Keep the temporary runtime mount private.  Some distributions mark / as a
# shared mount, which would otherwise propagate the tmpfs mount outside this
# test namespace and make cleanup order-dependent.
mount --make-rprivate /
mount -t tmpfs -o mode=0755 flowloom-private-run /run
if ! [ /var/run -ef /run ]; then
    mount -t tmpfs -o mode=0755 flowloom-private-var-run /var/run
fi
mkdir -p /var/run/flowloom-policy
mount -t tmpfs -o mode=0700 flowloom-policy-test /var/run/flowloom-policy
# The ordinary suite includes validation and fault-injection cases. TCX
# uses only the common router, peer and TCP fixture below.
controller_suite() {
for example in "$ROOT/policy/example.conf" "$ROOT/examples/policy.conf"; do
    "$BIN" nft "$example" > "$CFG.nft"
    nft -c -f "$CFG.nft"
done
cat > "$CFG.v6" <<'CONFIG'
lan lan 192.0.2.0/24 2001:db8:1::/64
wan 1 wan0 - 198.51.100.2 0.0.0.0/0
wan 2 wan1 - 2001:db8:2::2 ::/0
bypass 2001:db8:3::/64
group both balanced random 1:10:1000 2:10:1000
group blocked block random 1
rule 6 * * icmpv6 * both
rule 4 * * icmp * both
rule 4 * * tcp * both
rule 6 * * udp * blocked
default both
CONFIG
"$BIN" nft "$CFG.v6" > "$CFG.nft"
grep -F 'ip6 daddr 2001:db8:3::/64 return' "$CFG.nft" >/dev/null || fail "IPv6 bypass"
grep -F 'g_blocked drop' "$CFG.nft" >/dev/null || fail "block group"
nft -c -f "$CFG.nft"
invalid() {
    sed "$2" "$CFG" > "$CFG.bad"
    assert_no "$1" "$BIN" check "$CFG.bad"
}
invalid 'invalid address family' 's/rule 4/rule 5/'
invalid 'unsupported group selection' 's/balanced random/balanced sticky/'
invalid 'oversized interface name' 's/wan0/wan012345678901234/'
invalid 'invalid LAN prefix' 's/192.0.2.0\/24/192.0.2.999\/24/'
invalid 'ICMP port' 's/tcp 443/icmp 443/'
invalid 'IPv4 rule with ICMPv6' 's/tcp 443/icmpv6 */'
invalid 'duplicate group member' 's/1:10:1 2:10:3/1:10:1 1:10:3/'
invalid 'out-of-range mark reservation' 's/reserves 24/reserves 29/'
printf '%s\n' 'probe 1 -c' >> "$CFG.bad.probe"
cat "$CFG" "$CFG.bad.probe" > "$CFG.bad"
assert_no 'invalid probe address' "$BIN" check "$CFG.bad"
printf 'lan lan 192.0.2.0/24\000ignored\n' > "$CFG.bad"
cat "$CFG" >> "$CFG.bad"
assert_no 'embedded NUL' "$BIN" check "$CFG.bad"
assert_no 'inactive reload' "$BIN" reload "$CFG"
assert_no 'inactive tick' "$BIN" tick "$CFG"
assert_no 'inactive learn' "$BIN" learn "$CFG" </dev/null
test ! -e "$RUN/state" && test ! -e "$RUN/learn" || fail "inactive operation created state"
ip link set lo up
ip link add lan type dummy
ip link add wan0 type dummy
ip link add wan1 type dummy
ip link set lan up
ip link set wan0 up
ip link set wan1 up
ip -4 rule add fwmark 0x90000000/0xf0000000 table 4242 priority 9001
ip -4 route add blackhole 198.18.0.0/16 table 1001
"$BIN" check "$CFG" | grep -Fx ok >/dev/null || fail check
# A foreign table, exact rule, prefix or default must survive a failed apply.
nft create table inet flowloom
nft add chain inet flowloom other_owner
assert_no 'foreign nftables table' "$BIN" apply "$CFG"
"$BIN" stop "$CFG"
nft list chain inet flowloom other_owner >/dev/null
nft delete table inet flowloom
ip -4 route add blackhole default table 1002
assert_no 'foreign default route' "$BIN" apply "$CFG"
assert_no_rule_match 9001 'lookup 1001'
ip -4 route show table 1002 | grep -F 'blackhole default' >/dev/null || fail "foreign default removed"
ip -4 route del blackhole default table 1002
ip -4 rule add fwmark 0x2000000/0xf000000 table 1002 priority 9002
assert_no 'foreign policy rule' "$BIN" apply "$CFG"
assert_rule 9002 'lookup 1002'
ip -4 rule del fwmark 0x2000000/0xf000000 table 1002 priority 9002
ip -4 route add blackhole 203.0.113.0/24 table 1002
sed 's/203.0.113.2 0.0.0.0\/0/203.0.113.2 203.0.113.0\/24/' "$CFG" > "$CFG.prefix"
assert_no 'foreign prefix route' "$BIN" apply "$CFG.prefix"
routes=$(ip -4 route show table 1002) || fail "cannot inspect table 1002"
printf '%s\n' "$routes" | grep -F 'blackhole 203.0.113.0/24' >/dev/null || fail "prefix conflict removed"
case "$routes" in *default*) fail "partial WAN default leaked" ;; esac
ip -4 route del blackhole 203.0.113.0/24 table 1002
test ! -e "$RUN/state" || fail "empty rollback retained state"
# Simulated failures exercise failed kernel commits, missing tools and retry.
mkdir -p "$CFG.bin"
export SAVED_PATH="$PATH"
cat > "$CFG.bin/nft" <<'WRAP'
#!/bin/sh
case "$FAIL_MODE:$1" in
    commit:-f|list:list|all:*) exit 93 ;;
esac
PATH=$SAVED_PATH
exec nft "$@"
WRAP
cat > "$CFG.bin/ip" <<'WRAP'
#!/bin/sh
case "$FAIL_MODE:$2:$3" in
    remove:route:del|remove:rule:del|insert:rule:add) exit 91 ;;
esac
PATH=$SAVED_PATH
exec ip "$@"
WRAP
chmod 0755 "$CFG.bin/nft" "$CFG.bin/ip"
fail_mode() {
    failure=$1
    shift
    env PATH="$CFG.bin:$SAVED_PATH" FAIL_MODE="$failure" "$BIN" "$@"
}
assert_no 'apply with failed nft commit' fail_mode commit apply "$CFG"
assert_no 'apply with failed rule insertion' fail_mode insert apply "$CFG"
assert_no_rule_match 9001 'lookup 1001'
assert_no_rule 9002
test ! -e "$RUN/state" || fail "failed transaction still active"
"$BIN" apply "$CFG" || fail apply
nft list table inet flowloom >/dev/null || fail "flowloom table missing after apply"
assert_rule 9001 'lookup 4242'; assert_rule 9001 'lookup 1001'; assert_rule 9002 'lookup 1002'
test -f /var/run/flowloom-policy/state || fail "state missing after apply"
grep -Fx 'active=1' /var/run/flowloom-policy/state >/dev/null || fail "state inactive"
grep -E '^topology_hash=[0-9A-Fa-f]{8}$' /var/run/flowloom-policy/state >/dev/null || fail "topology hash missing"
"$BIN" apply "$CFG"
test "$(ip -4 rule show priority 9002 | grep -c 'lookup 1002')" = 1 || fail "duplicate rule after second apply"
# A health probe may block for one second per endpoint. It must never hold the
# operation lock while doing so, otherwise stop/reload could not recover.
cp "$CFG" "$CFG.probe"
printf '%s\n' 'probe 1 198.51.100.99' >> "$CFG.probe"
"$BIN" reload "$CFG.probe"
assert_no 'tick with outdated probe config' "$BIN" tick "$CFG"
assert_no 'learn with outdated probe config' "$BIN" learn "$CFG" </dev/null
cat > "$CFG.bin/ping" <<'WRAP'
#!/bin/sh
: > "$GATE.started"
i=0
while [ ! -e "$GATE.release" ] && [ "$i" -lt 200 ]; do
    sleep 0.05
    i=$((i+1))
done
exit 1
WRAP
chmod 0755 "$CFG.bin/ping"
start_probe() {
    rm -f "$CFG.ping.started" "$CFG.ping.release"
    env GATE="$CFG.ping" PATH="$CFG.bin:$SAVED_PATH" "$BIN" tick "$CFG.probe" &
    tick_pid=$!
    trap 'touch "$CFG.ping.release"; wait "$tick_pid" || true' EXIT
    i=0
    while [ ! -e "$CFG.ping.started" ] && [ "$i" -lt 100 ]; do
        sleep 0.05
        i=$((i+1))
    done
    test -e "$CFG.ping.started" || fail "tick did not enter blocking probe"
}
finish_probe() {
    touch "$CFG.ping.release"
    wait "$tick_pid" || fail "blocked tick failed"
    trap - EXIT
}
start_probe
assert_no 'concurrent probe' "$BIN" tick "$CFG.probe"
"$BIN" reload "$CFG.probe" || fail "identical reload blocked behind probe"
finish_probe
test ! -e "$RUN/health" || fail "stale probe changed health after identical reload"
start_probe
"$BIN" stop "$CFG.probe" || fail "stop blocked behind probe"
"$BIN" apply "$CFG.probe" || fail "reapply after stop failed"
finish_probe
test ! -e "$RUN/health" || fail "old probe changed new policy after stop and apply"
start_probe
printf '%s\n' '192.0.2.2 198.51.100.33 tcp 443 1001 60' | "$BIN" learn "$CFG.probe"
finish_probe
grep -Fx '1 0' "$RUN/health" >/dev/null || fail "current probe result was dropped"
nft list table inet flowloom | grep -F '198.51.100.33' >/dev/null || fail "tick lost a concurrent lease"
start_probe
"$BIN" stop "$CFG.probe" || fail "stop blocked behind health probe"
finish_probe
test ! -e "$RUN/state" && test ! -e "$RUN/health" || fail "stale tick recreated state after stop"
assert_no_table
echo 'probe concurrency passed: duplicate tick, reload, reapply, concurrent learning, stop'
"$BIN" apply "$CFG" || fail "reapply after probe lock test"
fail_mode all tick "$CFG"
for i in 1 2 3; do "$BIN" tick "$CFG"; done
test "$(grep -c '^active=' "$RUN/state")" = 1 || fail "state grew during tick"
test "$(wc -l < "$RUN/state")" -eq 5 || fail "unbounded state file"
fail_mode all learn "$CFG" </dev/null
"$BIN" reload "$CFG" || fail reload
nft list table inet flowloom >/dev/null || fail "flowloom table missing after reload"
changed="$CFG.changed"
sed 's/198.51.100.2/198.51.100.3/' "$CFG" > "$changed"
assert_no 'topology change on reload' "$BIN" reload "$changed"
assert_no 'topology change on apply' "$BIN" apply "$changed"
assert_no 'topology change on stop' "$BIN" stop "$changed"
assert_no 'topology change on tick' "$BIN" tick "$changed"
assert_no 'topology change on learn' "$BIN" learn "$changed" </dev/null
assert_no 'reload with failed nft commit' fail_mode commit reload "$CFG"
assert_no 'stop with failed nft list' fail_mode list stop "$CFG"
grep -Fx 'active=1' "$RUN/state" >/dev/null || fail "failed stop forgot active state"
nft list table inet flowloom >/dev/null || fail "table lost after rejected reload"
rm -f "$changed"
printf '%s\n' '192.0.2.2 198.51.100.10 tcp 443 1001 60' | "$BIN" learn "$CFG"
test -s /var/run/flowloom-policy/learn || fail "learn snapshot missing"
printf '%s\n' '192.0.2.2 198.51.100.10 tcp 443 1001 59' | fail_mode all learn "$CFG"
printf '%s\n' '192.0.2.2 198.51.100.11 tcp 443 1001 59' | assert_no 'learn with failed nft commit' fail_mode commit learn "$CFG"
grep -F '198.51.100.10' "$RUN/learn" >/dev/null || fail "failed learning update lost old snapshot"
"$BIN" reload "$CFG" || fail "reload after learn"
nft list table inet flowloom | grep -F '198.51.100.10' >/dev/null || fail "learned rule missing"
printf '%s\n' '192.0.2.2 198.51.100.10 tcp 443 1001 60' > "$CFG.stale"
touch -t 200001010000 "$CFG.stale"
"$BIN" learn "$CFG" < "$CFG.stale"
test ! -s /var/run/flowloom-policy/learn || fail "empty learn snapshot not cleared"
"$BIN" reload "$CFG" || fail "reload after clearing learn"
assert_no_lease 198.51.100.10
printf '%s\n' '192.0.2.2 198.51.100.11 tcp 443 1001 1' | "$BIN" learn "$CFG"
sleep 1
"$BIN" tick "$CFG"
test ! -s "$RUN/learn" || fail "expired lease still stored"
assert_no_lease 198.51.100.11
assert_no 'stop with failed route removal' fail_mode remove stop "$CFG"
test -f "$RUN/state" || fail "failed route cleanup forgot recovery state"
"$BIN" stop || fail "retry stop without config"
"$BIN" stop "$CFG" || fail "idempotent stop"
assert_no_table
assert_no_rule_match 9001 'lookup 1001'
assert_no_rule 9002
assert_rule 9001 'lookup 4242'
ip -4 route show table 1001 | grep -F '198.18.0.0/16' >/dev/null || fail "foreign route was removed"
"$BIN" apply "$CFG.v6"
ip -6 rule show priority 11002 | grep 'lookup 1002' >/dev/null || fail "missing IPv6 rule"
nft delete table inet flowloom
ip -6 route del default dev wan1 proto 196 table 1002
# The controller deliberately tries the deletion before checking whether
# the route is already absent. Keep that expected iproute2 diagnostic quiet.
if ! "$BIN" stop "$CFG.v6" 2>"$CFG.stderr"; then
    cat "$CFG.stderr" >&2
    fail "stop with missing table or route"
fi
assert_no_table
test ! -e "$RUN/state" || fail "stop with missing route left stale state"
line=$(ip -6 rule show priority 11002) || fail "cannot inspect IPv6 rule 11002"
test -z "$line" || fail "stop with missing route left an IPv6 rule"
echo 'stop passed with missing nftables table and IPv6 route'
}

if [ "$mode" = fixture ]; then
    controller_suite
else
    ip link set lo up
fi

# End-to-end proof through isolated client and peer namespaces. A separate
# fixture owns masquerading and validates both the packet and connection bits.
# /run is private, including any ip-netns mounts created below.
PROBE=$ROOT/tests/policy/build/udp-probe
ip netns add fl_client
ip netns add fl_peer
pair() {
    ip link add "$1" type veth peer name "$2"
    ip link set "$2" netns "$3"
    ip addr add "$4" dev "$1"
    ip link set "$1" up
    ip -n "$3" addr add "$5" dev "$2"
    ip -n "$3" link set "$2" up
}
ip -n fl_client link set lo up
ip -n fl_peer link set lo up
pair lanp cl fl_client 192.0.2.129/25 192.0.2.130/25
ip -n fl_client addr add 192.0.2.131/25 dev cl
pair wa pa fl_peer 198.51.100.1/24 198.51.100.2/24
pair wb pb fl_peer 203.0.113.1/24 203.0.113.2/24
ip -n fl_client route add default via 192.0.2.129
ip -n fl_peer addr add 192.0.2.10/32 dev lo
for suffix in 11 12 13 14; do ip -n fl_peer addr add "192.0.2.$suffix/32" dev lo; done
echo 1 >/proc/sys/net/ipv4/ip_forward
for f in /proc/sys/net/ipv4/conf/*/rp_filter; do echo 0 > "$f"; done
nft -f - <<'TEST_NAT'
table inet fixture {
    chain before {
        type filter hook prerouting priority -170; policy accept;
        iifname "lanp" udp dport 4443 meta mark set 0x80000001
        iifname "lanp" udp dport 4443 ct state new ct mark set 0x40000002
    }
    chain after {
        type filter hook prerouting priority -140; policy accept;
        iifname "lanp" udp dport 4443 meta mark & 0xf0ffffff != 0x80000001 drop
        iifname "lanp" udp dport 4443 ct mark & 0xf0ffffff != 0x40000002 drop
        ct direction reply meta mark & 0x0f000000 != 0 drop
    }
    chain post {
        type nat hook postrouting priority srcnat; policy accept;
        oifname { "wa", "wb" } masquerade
    }
    chain verify_nat {
        type filter hook postrouting priority 110; policy accept;
        oifname "wa" tcp dport 80 ip saddr != 198.51.100.1 drop
        oifname "wb" tcp dport 80 ip saddr != 203.0.113.1 drop
    }
}
TEST_NAT
cat > "$CFG.live" <<'LIVE'
lan lanp 192.0.2.128/25
wan 1 a wa 198.51.100.2 198.51.100.1 - 10 1
wan 2 b wb 203.0.113.2 203.0.113.1 - 10 3
group primary main random 1:10:1 2:20:1
group second main random 2
group balance balanced random 1:10:1 2:10:3
service 1001 second
service 1039 primary
service 5001 second
service 3342 primary
service 5002 second
default primary
LIVE
"$BIN" apply "$CFG.live"
STATE=$(dirname "$CFG")/daemon
"$ROOT/app/flowloomd" --profile tiny --interface lanp --learning --http \
    --state-dir "$STATE" --rules "$ROOT/engine/build/services.flr" &
daemon=$!
observer=
cleanup_services() {
    if [ -n "$observer" ]; then
        kill "$observer" 2>/dev/null || true
        wait "$observer" 2>/dev/null || true
    fi
    kill "$daemon" 2>/dev/null || true
    wait "$daemon" 2>/dev/null || true
}
trap cleanup_services EXIT
i=0
while [ "$i" -lt 30 ]; do
    test -S "$STATE/events.sock" && test -f "$STATE/status.json" && break
    kill -0 "$daemon" || fail "flowloomd exited before startup"
    sleep 1
    i=$((i + 1))
done
test -S "$STATE/events.sock" && test -f "$STATE/status.json" || fail "flowloomd socket not ready"
event_source=$STATE/events.sock
if [ "$mode" = tcx ]; then
    event_source=$STATE/records.json
    # Enable detailed evidence only in this isolated, temporary state directory.
    printf '%s\n' 90 > "$STATE/request.tmp"
    chmod 0600 "$STATE/request.tmp"
    mv "$STATE/request.tmp" "$STATE/detail.request"
    # The two phases can overlap ten handshakes before the next meter scan.
    # Use 32 sample slots in this isolated fixture. Tiny has only eight.
    "$ROOT/observer/flowloom-observer" --object "$ROOT/observer/observe.bpf.o" \
        --interface lanp --socket "$STATE/events.sock" --profile small --mode observe --http &
    observer=$!
    observer_ready() {
        grep -F '"online":true' "$STATE/status.json" >/dev/null &&
        grep -E '"observer_pid":'"$observer"'[,}]' "$STATE/status.json" >/dev/null &&
        grep -E '"detail_left":[1-9]' "$STATE/status.json" >/dev/null
    }
    i=0
    while [ "$i" -lt 30 ]; do
        observer_ready && break
        kill -0 "$observer" && kill -0 "$daemon" || fail "TCX observer or daemon exited"
        sleep 1
        i=$((i + 1))
    done
    observer_ready || fail "TCX observer not online or detail unavailable"
fi
"$ROOT/tests/policy/build/tcp-learning" "$BIN" "$CFG.live" "$event_source" \
    "$STATE/learn.txt" "$CFG.snapshot" "$mode"
if [ "$mode" = tcx ]; then
    observer_ready || fail "TCX observer lost heartbeat"
    kill "$observer"
    wait "$observer" || fail "observer exit"
    observer=
fi
kill "$daemon"
wait "$daemon"
trap - EXIT
if [ "$mode" = tcx ]; then
    "$BIN" stop "$CFG.live"
    assert_no_table
    echo 'TCX policy learning passed: real HTTP evidence, daemon lease, WAN affinity and client isolation'
    exit 0
fi
ip netns exec fl_peer "$PROBE" peer > "$CFG.ready" &
server=$!
trap 'kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true' EXIT
i=0
while [ "$i" -lt 30 ]; do
    test -s "$CFG.ready" && break
    kill -0 "$server" || fail "UDP peer exited before startup"
    sleep 1
    i=$((i + 1))
done
test -s "$CFG.ready" || fail "peer not ready"
client() { ip netns exec fl_client "$PROBE" "$@"; }
client 43000 1
printf '%s\n' '192.0.2.130 192.0.2.10 udp 4443 1001 60' | "$BIN" learn "$CFG.live"
client 43000 1
client 43001 2
"$BIN" learn "$CFG.live" </dev/null
client 43001 2
client 43002 1
sed 's/default primary/default balance/' "$CFG.live" > "$CFG.dual"
"$BIN" reload "$CFG.dual"
client balance

# Use deterministic main/backup selection for failover. Under 1:3 random
# balancing, even a broken probe could send the next flow to WAN2 by chance.
cp "$CFG.live" "$CFG.health"
printf '%s\n' 'probe 1 198.51.100.99' >> "$CFG.health"
ip -n fl_peer addr add 198.51.100.99/32 dev pa
"$BIN" reload "$CFG.health"
"$BIN" tick "$CFG.health" >/dev/null
client 43003 1
ip -n fl_peer addr del 198.51.100.99/32 dev pa
"$BIN" tick "$CFG.health" >/dev/null
grep -Fx '1 0' "$RUN/health" >/dev/null || fail "WAN1 was not marked down"
client 43004 2
client 43003 1
ip -n fl_peer addr add 198.51.100.99/32 dev pa
"$BIN" tick "$CFG.health" >/dev/null
grep -Fx '1 1' "$RUN/health" >/dev/null || fail "WAN1 did not recover"
client 43005 1
client 43004 2
client 43003 1
echo 'WAN health passed: reachable, down, recovered, established flows preserved'
"$BIN" stop "$CFG.health"
assert_no_table
echo 'policy netns smoke passed'
EOF
chmod 0755 "$TMP/in-netns.sh"
unshare -n -m --pid --fork --kill-child --mount-proc -- "$TMP/in-netns.sh" "$BIN" "$TMP/policy.conf" "$ROOT" "$mode"
