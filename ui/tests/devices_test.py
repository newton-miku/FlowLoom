#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Exercise the OpenWrt inventory helper with synthetic, local-only data."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "openwrt/root/usr/libexec/flowloom/devices"
SHELL = os.environ.get("FLOWLOOM_TEST_SH") or (
    r"C:\Program Files\Git\usr\bin\sh.exe" if os.name == "nt" else "/bin/sh"
)


def write(path: Path, text: str) -> None:
    path.write_bytes(text.encode("utf-8"))


def tool(directory: Path, name: str, body: str) -> None:
    path = directory / name
    write(path, "#!/bin/sh\n" + body + "\n")
    path.chmod(0o755)


def run_case(*, with_map: bool = True, bridge: bool = True, iwinfo: bool = True) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        fakebin = root / "bin"
        fakebin.mkdir()
        net = root / "sys"
        (net / "brlan/brif/ra0").mkdir(parents=True)
        (net / "brlan/brif/lan2").mkdir()
        (net / "ra0/phy80211").mkdir(parents=True)
        (net / "lan2").mkdir()
        write(net / "lan2/speed", "1000\n")
        write(root / "dhcp.leases", """\
0 00:11:22:33:44:01 192.0.2.21 desktop *
0 02:11:22:33:44:55 192.0.2.22 xiaomi-phone *
0 01:00:5e:00:00:01 192.0.2.23 multicast *
0 00:00:00:00:00:00 192.0.2.24 zero *
0 02:11:22:33:44:56 192.0.2.25 * *
1000 02:11:22:33:44:57 192.0.2.26 expired *
0 02:11:22:33:44:58 192.0.2.27 previous *
""")
        if with_map:
            write(root / "clients.tsv", "run\t42\tbrlan\n" + "".join(
                f"device-{i:03d}\t192.0.2.{20 + i}\n" for i in range(1, 8)
            ) + "device-008\t2001:db8::21\n")

        # The restricted PATH hides optional utilities even on hosts where
        # real iproute2/iwinfo binaries are installed. Never query host traffic.
        for command in ("awk", "grep", "cat"):
            tool(fakebin, command, f'exec /usr/bin/{command} "$@"')
        tool(fakebin, "date", "printf '2000\\n'")
        tool(fakebin, "ip", """\
cat <<'EOF'
192.0.2.21 dev brlan lladdr 00:11:22:33:44:01 REACHABLE
192.0.2.22 dev brlan lladdr 02:11:22:33:44:55 REACHABLE
192.0.2.23 dev brlan lladdr 01:00:5e:00:00:01 REACHABLE
192.0.2.26 dev brlan lladdr 02:11:22:33:44:57 FAILED
192.0.2.27 dev brlan lladdr 02:11:22:33:44:59 REACHABLE
2001:db8::21 lladdr 00:11:22:33:44:01 STALE
EOF""")
        if bridge:
            tool(fakebin, "bridge", """\
cat <<'EOF'
00:11:22:33:44:01 dev lan2 master brlan
02:11:22:33:44:55 dev ra0 master brlan
EOF""")
        if iwinfo:
            tool(fakebin, "iwinfo", """\
case "$2" in
  info) printf 'Channel: 36 (5.180 GHz)\\n' ;;
  assoclist) printf '02:11:22:33:44:55 -42 dBm\\nTX: 866 MBit/s\\nRX: 780 MBit/s\\n' ;;
esac""")
        tool(fakebin, "uci", """\
cat <<'EOF'
mwrt_behav.@dev[0].mac='00:11:22:33:44:01'
mwrt_behav.@dev[0].icon='pc'
mwrt_behav.@dev[0].cname='桌面主机'
EOF""")
        env = os.environ | {
            "PATH": "./bin",
            "FLOWLOOM_RUNDIR": ".",
            "FLOWLOOM_LEASES": "./dhcp.leases",
            "FLOWLOOM_NET": "./sys",
        }
        result = subprocess.run([SHELL, str(SCRIPT)], env=env, cwd=root,
                                capture_output=True, check=True, timeout=15)
        return json.loads(result.stdout)


def inventory(**kwargs) -> dict:
    snapshot = run_case(**kwargs)
    assert snapshot["device_epoch"] == "42"
    assert snapshot["interface"] == "brlan"
    assert len(snapshot["devices"]) == 8
    devices = {row["ip"]: row for row in snapshot["devices"]}
    assert set(devices) == {f"192.0.2.{i}" for i in range(21, 28)} | {"2001:db8::21"}
    return devices


def main() -> None:
    assert run_case(with_map=False) == {"devices": []}
    devices = inventory()
    desktop = devices["192.0.2.21"]
    assert desktop["alias"] == "桌面主机" and desktop["kind"] == "电脑"
    assert desktop["link_kind"] == "wired" and desktop["iface"] == "lan2"
    assert desktop["private_mac"] is False and desktop["link_rate_mbps"] == 1000
    ipv6 = devices["2001:db8::21"]
    assert ipv6["client"] != desktop["client"] and ipv6["mac"] == desktop["mac"]
    assert ipv6["hostname"] == desktop["hostname"] == "desktop"
    phone = devices["192.0.2.22"]
    assert phone["private_mac"] is True and phone["link_kind"] == "wireless"
    assert phone["iface"] == "ra0" and phone["band"] == "5"
    assert phone["rssi_dbm"] == -42 and phone["link_rate_mbps"] == 866
    assert phone["rx_mbps"] == 780
    for ip in ["192.0.2.23", "192.0.2.24", "192.0.2.26"]:
        assert devices[ip]["mac"] == devices[ip]["hostname"] == ""
        assert devices[ip]["private_mac"] is None
    assert devices["192.0.2.25"]["mac"] and not devices["192.0.2.25"]["hostname"]
    assert devices["192.0.2.27"]["mac"] == "02:11:22:33:44:59"
    assert not devices["192.0.2.27"]["hostname"], "DHCP name belongs to the previous MAC"

    no_radio = inventory(iwinfo=False)["192.0.2.22"]
    assert no_radio["link_kind"] == "wireless" and no_radio["iface"] == "ra0"
    assert not no_radio["band"] and no_radio["rssi_dbm"] is None
    assert no_radio["link_rate_mbps"] is no_radio["rx_mbps"] is None
    no_bridge = inventory(bridge=False)
    assert no_bridge["192.0.2.21"]["link_kind"] == "unknown"
    assert no_bridge["192.0.2.22"]["rssi_dbm"] == -42
    minimal = inventory(bridge=False, iwinfo=False)["192.0.2.22"]
    assert minimal["link_kind"] == "unknown" and not minimal["iface"]
    assert minimal["hostname"] == "xiaomi-phone"
    print("Device inventory: dual-stack, leases, labels, optional bridge and iwinfo passed")


if __name__ == "__main__":
    main()
