#!/bin/sh
# Root-only integration test. Every command that can touch networking runs in
# a dedicated network namespace. Runtime files are hidden by a mount namespace.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "policy netns test requires root" >&2; exit 77; }
for command_name in ip nft unshare mount grep; do
    command -v "$command_name" >/dev/null 2>&1 || { echo "missing test dependency: $command_name" >&2; exit 77; }
done
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
BIN=${FLOWLOOM_POLICY_BIN:-$ROOT/.local/policy/flowloom-policy}
[ -x "$BIN" ] || BIN=$ROOT/policy/flowloom-policy
[ -x "$BIN" ] || { echo "build flowloom-policy first" >&2; exit 2; }
TMP=$(mktemp -d)
cleanup() { status=$?; set +e; rm -rf "$TMP"; exit "$status"; }
trap cleanup EXIT INT TERM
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
BIN=$1; CFG=$2
fail() { echo "policy netns test: $*" >&2; exit 1; }
assert_no() { if "$@"; then fail "unexpected success: $*"; fi; }
assert_no_rule() { if ip -4 rule show priority "$1" | grep -q .; then fail "unexpected rule $1"; fi; }
assert_no_rule_match() { if ip -4 rule show priority "$1" | grep -F "$2" >/dev/null; then fail "unexpected rule $1 $2"; fi; }
assert_rule() { line=$(ip -4 rule show priority "$1" || true); printf '%s\n' "$line" | grep -F "$2" >/dev/null || fail "missing rule $1"; }
# Keep the temporary runtime mount private.  Some distributions mark / as a
# shared mount, which would otherwise propagate the tmpfs mount outside this
# test namespace and make cleanup order-dependent.
mount --make-rprivate /
mkdir -p /var/run/flowloom-policy
mount -t tmpfs flowloom-policy-test /var/run/flowloom-policy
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
"$BIN" apply "$CFG" || fail apply
nft list table inet flowloom >/dev/null || fail "flowloom table missing after apply"
assert_rule 9001 'lookup 4242'; assert_rule 9001 'lookup 1001'; assert_rule 9002 'lookup 1002'
test -f /var/run/flowloom-policy/state || fail "state missing after apply"
grep -Fx 'active=1' /var/run/flowloom-policy/state >/dev/null || fail "state inactive"
grep -E '^topology_hash=[0-9A-Fa-f]{8}$' /var/run/flowloom-policy/state >/dev/null || fail "topology hash missing"
"$BIN" reload "$CFG" || fail reload
nft list table inet flowloom >/dev/null || fail "flowloom table missing after reload"
changed="$CFG.changed"
sed 's/198.51.100.2/198.51.100.3/' "$CFG" > "$changed"
if "$BIN" reload "$changed" >/dev/null 2>&1; then fail "topology-changing reload accepted"; fi
nft list table inet flowloom >/dev/null || fail "table lost after rejected reload"
rm -f "$changed"
printf '%s\n' '192.0.2.2 198.51.100.10 tcp 443 1001 60' | "$BIN" learn "$CFG"
test -s /var/run/flowloom-policy/learn || fail "learn snapshot missing"
"$BIN" reload "$CFG" || fail "reload after learn"
nft list table inet flowloom | grep -F '198.51.100.10' >/dev/null || fail "learned rule missing"
printf '' | "$BIN" learn "$CFG"
test ! -s /var/run/flowloom-policy/learn || fail "empty learn snapshot not cleared"
"$BIN" reload "$CFG" || fail "reload after clearing learn"
if nft list table inet flowloom | grep -F '198.51.100.10' >/dev/null; then fail "stale learned rule survived"; fi
"$BIN" stop "$CFG" || fail stop
assert_no nft list table inet flowloom
assert_no_rule_match 9001 'lookup 1001'
assert_no_rule 9002
assert_rule 9001 'lookup 4242'
ip -4 route show table 1001 | grep -F '198.18.0.0/16' >/dev/null || fail "foreign route was removed"
echo 'policy netns smoke passed'
EOF
chmod 0755 "$TMP/in-netns.sh"
unshare -n -m --mount-proc -- "$TMP/in-netns.sh" "$BIN" "$TMP/policy.conf"
