#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-only
# Supply only synthetic sysfs, UCI, routes, leases and neighbours.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
HELPER="$ROOT/openwrt/root/usr/libexec/flowloom"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
trap 'exit 1' HUP INT TERM
export FLOWLOOM_NET="$T/net" FLOWLOOM_PROC_NET="$T/proc" FLOWLOOM_RUNDIR="$T"
export FLOWLOOM_LEASES="$T/leases" PATH="$T/bin:$PATH"
mkdir -p "$T/bin" "$T/proc" "$T/net"
cat >"$T/bin/uci" <<'EOF'
#!/bin/sh
cat "$FLOWLOOM_RUNDIR/$3"
EOF
cat >"$T/bin/ubus" <<'EOF'
#!/bin/sh
cat "$FLOWLOOM_RUNDIR/dump"
EOF
cat >"$T/bin/ip" <<'EOF'
#!/bin/sh
case "$1" in
    -4|-6) cat "$FLOWLOOM_RUNDIR/routes$1" ;;
    neigh) cat "$FLOWLOOM_RUNDIR/neigh.$4" ;;
    *) exit 1 ;;
esac
EOF
cat >"$T/bin/bridge" <<'EOF'
#!/bin/sh
cat "$FLOWLOOM_RUNDIR/fdb.$4"
EOF
echo '#!/bin/sh' >"$T/bin/iwinfo"
chmod +x "$T/bin/"*
link() {
    local d="$T/net/$1"
    mkdir -p "$d"
    echo "$2" >"$d/ifindex"
    echo "${3:-1}" >"$d/type"
    echo "${4:-up}" >"$d/operstate"
}
discover() { sh "$HELPER/interfaces" "$@"; }
reject() {
    if discover validate "$1" "${2:-4}"; then echo "unexpected interface accepted $1" >&2; exit 1; fi
}
none() {
    if discover recommend '' "${1:-4}"; then echo "unsafe recommendation" >&2; exit 1; fi
}
link lo 1 772; link br-lan 11; link lan1 12; link lan2 13
link uplink 14; link fiber 15; link ether 16; link br-iot 17
link auto 18; link odd 19; link tun 20 65534; link standby 21 1 down
mkdir -p "$T/net/br-lan/bridge" "$T/net/br-lan/brif/lan1" "$T/net/lan2/master" "$T/net/br-iot/bridge"
echo 11 >"$T/net/lan2/master/ifindex"
: >"$T/network"
: >"$T/firewall"
none
discover validate br-lan 4
reject br-lan,br-iot
cat >"$T/network" <<'EOF'
network.lan.device='br-lan'
network.newname.device='uplink'
network.other.device='br-iot'
network.lan3.device='standby'
EOF
cat >"$T/firewall" <<'EOF'
firewall.@zone[0].name='lan'
firewall.@zone[0].network='lan' 'other'
firewall.@zone[1].network='newname'
firewall.@zone[1].name='wan'
firewall.@zone[1].device='ether'
EOF
echo 'fiber 00000000 00000000 0003 0 0 2 00000000' >"$T/proc/route"
discover list '' 4 >"$T/list.json"
grep -F '"recommended":["br-iot","br-lan"]' "$T/list.json" >/dev/null
grep -F '"name":"lan2","ifindex":13,"kind":"port","role":"lan"' "$T/list.json" >/dev/null
[ "$(discover recommend '' 4)" = br-iot,br-lan ]
none 1
discover validate br-iot,br-lan 4
discover validate lan1 4
discover validate odd 4
reject br-lan,br-iot 1
for invalid in '' 'auto' 'lo' 'tun' 'uplink' 'fiber' 'ether' 'br-lan,lan1' 'lan1,br-lan' \
        'lan1,lan2' 'lan2,br-iot' 'odd,br-lan' 'br-lan,br-lan' 'br-lan,' ',br-lan' 'br-lan,,br-iot' \
        'br lan' '..' '--bad' 'bad/example' '0123456789012345' 'missing'; do
    reject "$invalid"
done
echo 'default via 192.0.2.1 dev br-iot table 100' >"$T/routes-4"
[ "$(discover recommend '' 4)" = br-lan ]
reject br-iot
echo '00000000000000000000000000000000 00 0 00 0 00 0 0 00000003 lan2' >"$T/proc/ipv6_route"
none
reject br-lan
: >"$T/proc/ipv6_route"
: >"$T/routes-4"
link eth0 22
link eth0.5 23
link eth0.8 24
link eth0.9 25
mkdir -p "$T/net/lan1/lower_eth0"
cat >>"$T/network" <<'EOF'
network.lan4.device='eth0.5'
network.lan5.device='eth0.8'
network.wan6.device='eth0.9'
EOF
[ "$(discover recommend '' 4)" = br-iot,br-lan,eth0.5,eth0.8 ]
discover validate br-lan,br-iot,eth0.8,eth0.5 4
reject eth0
reject eth0.9
reject eth0.8,eth0
link br-other 26
echo "network.lan6.device='br-other'" >>"$T/network"
none
reject 'br-lan,br-iot,eth0.8,eth0.5,br-other'
if command -v jsonfilter >/dev/null 2>&1; then
    : >"$T/network"
    echo '{"interface":[{"interface":"lan1","l3_device":"br-lan"},{"interface":"newname","device":"uplink","l3_device":"odd"},{"interface":"lan2","device":"br-iot"}]}' >"$T/dump"
    [ "$(discover recommend '' 4)" = br-iot,br-lan ]
    reject uplink
    reject odd
fi
echo 'Interface discovery, default routes, LAN recommendations and conflicts passed'
(
    export FLOWLOOM_NET="$T/net-wan" FLOWLOOM_PROC_NET="$T/proc-wan"
    mkdir "$FLOWLOOM_NET" "$FLOWLOOM_PROC_NET"
    : >"$T/dump"
    for entry in br-lan:11 lan1:12 eth0:13 eth1:14 lan4:15 pppoe-wan:16 eth2:17 eth2.10:18; do
        port=$FLOWLOOM_NET/${entry%:*}
        mkdir -p "$port"
        echo 1 >"$port/type"
        echo "${entry#*:}" >"$port/ifindex"
    done
    cd "$FLOWLOOM_NET"
    mkdir br-lan/bridge br-lan/lower_lan1 lan1/lower_eth0 lan4/lower_eth0 \
          lan1/device lan4/device eth0/device eth1/device eth2/device
    echo 512 >pppoe-wan/type
    cat >"$T/network" <<'EOF'
network.lan.device='br-lan'
network.cell.device='eth1'
network.cellv6.device='eth1'
network.wan.device='lan4'
network.wan6.device='pppoe-wan'
network.secondary.device='eth2.10'
EOF
    cat >"$T/firewall" <<'EOF'
firewall.@zone[0].name='lan'
firewall.@zone[0].network='lan'
firewall.@zone[1].name='wan'
firewall.@zone[1].network='wan' 'wan6' 'cell' 'cellv6' 'secondary'
EOF
    printf 'port eth1 14\nport eth2 17\nport lan4 15\nend 0\n' >"$T/ports"
    discover wan >"$T/actual"; cmp "$T/actual" "$T/ports"
    # A switch CPU link with only one WAN child is still intentionally
    # excluded. Its existence alone should never flag a missing WAN.
    rmdir lan1/lower_eth0
    discover wan >"$T/actual"; cmp "$T/actual" "$T/ports"
    mkdir eth2.20; echo 19 >eth2.20/ifindex; echo 1 >eth2.20/type
    echo "network.lan2.device='eth2.20'" >>"$T/network"
    printf 'port eth1 14\nport lan4 15\nend 1\n' >"$T/ports"
    discover wan >"$T/actual"; cmp "$T/actual" "$T/ports"
    echo "network.lan3.device='eth1'" >>"$T/network"
    printf 'port lan4 15\nend 1\n' >"$T/ports"
    discover wan >"$T/actual"; cmp "$T/actual" "$T/ports"
    echo 'WAN dedicated, PPP, DSA, dual-stack and mixed VLAN checks passed'
)
cat >"$T/clients.tsv" <<'EOF'
run	900-1	br-lan,br-iot
device-001	192.0.2.1	11
device-002	192.0.2.1	17
device-003	192.0.2.2	11
device-004	192.0.2.2	17
device-005	fe80::a	11
device-006	fe80::a	17
device-007	fe80::a	999
device-008	fe80::a
EOF
echo '0 00:11:22:33:44:01 192.0.2.2 mobile *' >"$T/leases"
echo '00:11:22:33:44:01 dev lan1 master br-lan' >"$T/fdb.br-lan"
echo '00:11:22:33:44:02 dev lan9 master br-iot' >"$T/fdb.br-iot"
cat >"$T/neigh.br-lan" <<'EOF'
192.0.2.1 lladdr 00:11:22:33:44:01 REACHABLE
192.0.2.2 dev br-iot lladdr 00:11:22:33:44:02 REACHABLE
fe80::a lladdr 00:11:22:33:44:01 STALE
EOF
cat >"$T/neigh.br-iot" <<'EOF'
192.0.2.1 dev br-iot lladdr 00:11:22:33:44:02 REACHABLE
192.0.2.2 dev br-iot lladdr 00:11:22:33:44:03 FAILED
fe80::a dev br-iot lladdr 00:11:22:33:44:02 REACHABLE
EOF
sh "$HELPER/devices" >"$T/devices.json"
for pair in '"11":"br-lan"' '"17":"br-iot"' \
    '"client":"device-001","ip":"192.0.2.1","mac":"00:11:22:33:44:01"' \
    '"client":"device-002","ip":"192.0.2.1","mac":"00:11:22:33:44:02"' \
    '"client":"device-003","ip":"192.0.2.2","mac":""' \
    '"client":"device-004","ip":"192.0.2.2","mac":""' \
    '"client":"device-005","ip":"fe80::a","mac":"00:11:22:33:44:01"' \
    '"client":"device-006","ip":"fe80::a","mac":"00:11:22:33:44:02"' \
    '"ifindex":11,"observer":"br-lan","hostname":"mobile"' \
    '"ifindex":17,"observer":"br-iot","hostname":""' \
    '"ifindex":999,"observer":"","hostname":""' '"iface":"lan1"' '"iface":"lan9"'; do
    grep -F "$pair" "$T/devices.json" >/dev/null || { cat "$T/devices.json"; exit 1; }
done
if grep -F '"device-008"' "$T/devices.json"; then exit 1; fi
echo 'Multi-interface inventory keeps equal IPv4 and link-local IPv6 addresses separate'
