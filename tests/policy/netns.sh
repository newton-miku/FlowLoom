#!/bin/sh
# Root-only isolated nftables policy smoke test. No external network is used.
set -eu
[ "$(id -u)" -eq 0 ] || { echo "netns test requires root" >&2; exit 77; }
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
BIN=${FLOWLOOM_POLICY_BIN:-$ROOT/.local/policy/flowloom-policy}
[ -x "$BIN" ] || BIN=$ROOT/policy/flowloom-policy
[ -x "$BIN" ] || { echo "build flowloom-policy first" >&2; exit 2; }
NS="flowloom-$$"
HOST="flh$$"
cleanup(){ set +e; ip netns del "$NS" 2>/dev/null; ip link del "$HOST" 2>/dev/null; }
trap cleanup EXIT INT TERM
ip netns add "$NS"
ip link add "$HOST" type veth peer name lan
ip link set lan netns "$NS"
ip addr add 192.0.2.2/24 dev "$HOST"
ip link set "$HOST" up
ip -n "$NS" link set lo up
ip -n "$NS" link set lan up
ip -n "$NS" addr add 192.0.2.1/24 dev lan
ip -n "$NS" link add wan0 type dummy
ip -n "$NS" link add wan1 type dummy
ip -n "$NS" link set wan0 up
ip -n "$NS" link set wan1 up
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"; cleanup' EXIT INT TERM
cat >"$TMP/policy.conf" <<'EOF'
lan lan 192.0.2.0/24
reserves 24 1000 11000
wan 1 a wan0 - 198.51.100.2 0.0.0.0/0 10 1
wan 2 b wan1 - 203.0.113.2 0.0.0.0/0 10 3
group dual balanced random 1:10:1 2:10:3
rule 4 * * tcp 443 dual
service 1001 dual
default dual
EOF
ip netns exec "$NS" mkdir -p /var/run/flowloom-policy
ip netns exec "$NS" "$BIN" check "$TMP/policy.conf"
ip netns exec "$NS" "$BIN" nft "$TMP/policy.conf" >"$TMP/rules.nft"
ip netns exec "$NS" nft -c -f "$TMP/rules.nft"
ip netns exec "$NS" nft -f "$TMP/rules.nft"
ip netns exec "$NS" nft list table inet flowloom >/dev/null
printf '192.0.2.2 198.51.100.10 tcp 443 1001 60\n' | ip netns exec "$NS" "$BIN" learn "$TMP/policy.conf"
ip netns exec "$NS" "$BIN" nft "$TMP/policy.conf" | grep -F 'ip saddr 192.0.2.2 ip daddr 198.51.100.10 tcp dport 443' >/dev/null
ip netns exec "$NS" "$BIN" stop "$TMP/policy.conf"
! ip netns exec "$NS" nft list table inet flowloom >/dev/null 2>&1
echo 'policy netns smoke passed'
