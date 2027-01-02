#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Run the real rpcd backend in a temporary tree without touching live policy."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[2]
TESTS = ROOT / "ui/tests"
SCRIPT = ROOT / "openwrt/root/usr/libexec/rpcd/flowloom"
SH = Path(shutil.which("sh") or "")
if os.name == "nt" and not SH.is_file():
    git = shutil.which("git")
    if git:
        SH = Path(git).resolve().parents[1] / "usr/bin/sh.exe"
assert SH.is_file(), f"POSIX shell not found: {SH}"


def shell_path(path):
    path = Path(path).resolve()
    if os.name != "nt":
        return str(path)
    # Resolve the actual Git Bash mount, including checkouts on other drives.
    return subprocess.check_output([str(SH.parent / "cygpath.exe"), "-u", str(path)],
                                   text=True).strip()


with tempfile.TemporaryDirectory(prefix="flowloom rpc ") as directory:
    t = Path(directory)
    runtime = t / "run"
    runtime.mkdir()
    settings = t / "flowloom.settings"
    policy_config = t / "flowloom.policy"
    policy = t / "mock policy"
    monitor = t / "mock policy init"
    monitor_log = t / "init.log"
    monitor.write_bytes(b'#!/bin/sh\necho "$*" >>"$MOCK_INIT_LOG"\n'
                        b'[ ! -e /proc/self/fd/9 ] || exit 1\n'
                        b'[ "$MOCK_INIT_FAIL" != 1 ] && [ "$MOCK_INIT_FAIL" != "$1" ]\n')
    monitor.chmod(0o755)
    core_init = t / "mock core init"
    core_log = t / "core-init.log"
    core_init.write_bytes(b'#!/bin/sh\necho "$*" >>"$MOCK_CORE_INIT_LOG"\n'
                          b'[ "$MOCK_CORE_INIT_FAIL" != 1 ]\n')
    core_init.chmod(0o755)
    core = t / "mock core"
    core.write_bytes(b"""#!/bin/sh
set -eu
case "$1" in
    --l0-info) [ "$#" = 1 ] || exit 1; cat "$MOCK_INFO" ;;
    --http-diag)
        [ "$#" = 4 ] && [ "$3" = --state-dir ] && [ "$4" = "$FLOWLOOM_RUNDIR" ] || exit 1
        [ -z "$(cat)" ] || exit 1
        echo "$2" >"$MOCK_PAGE_INPUT"
        if [ -s "$MOCK_AFTER" ]; then cp "$MOCK_AFTER" "$4/status.json"; fi
        cat "$MOCK_REPLY" ;;
    --records-page)
        [ "$#" = 3 ] && [ "$2" = --state-dir ] && [ "$3" = "$FLOWLOOM_RUNDIR" ] || exit 1
        cat >"$MOCK_PAGE_INPUT"
        if [ -s "$MOCK_AFTER" ]; then cp "$MOCK_AFTER" "$3/status.json"; fi
        if [ -e "$MOCK_STOP" ]; then echo 0 >"$3/detail.request"; fi
        cat "$MOCK_REPLY" ;;
    *) exit 1 ;;
esac
""")
    core.chmod(0o755)
    info = t / "info"
    page_input = t / "page_input"
    reply = t / "reply"
    after = t / "after"
    stop = t / "stop"
    log = t / "policy.log"
    snapshot = t / "preview.conf"
    # Execute a copy so the source checkout stays untouched on POSIX hosts.
    shutil.copyfile(TESTS / "mock_policy.sh", policy)
    policy.chmod(0o755)
    mock_filter = t / "jsonfilter"
    mock_filter.write_bytes(b'#!/bin/sh\nexec "$MOCK_PYTHON" "$MOCK_FILTER" "$@"\n')
    mock_filter.chmod(0o755)
    run = dict(os.environ,
               FLOWLOOM_RUNDIR=shell_path(runtime),
               FLOWLOOM_SETTINGS=shell_path(settings),
               FLOWLOOM_POLICY_CONFIG=shell_path(policy_config),
               FLOWLOOM_POLICY_BIN=shell_path(policy),
               FLOWLOOM_POLICY_INIT=shell_path(monitor),
               FLOWLOOM_CORE_INIT=shell_path(core_init),
               FLOWLOOM_CORE_BIN=shell_path(core),
               FLOWLOOM_RULES_BIN=shell_path(t / "mock updater"),
               FLOWLOOM_INTERFACES_BIN=shell_path(t / "absent-interfaces"),
               MOCK_INFO=shell_path(info),
               MOCK_PAGE_INPUT=shell_path(page_input),
               MOCK_REPLY=shell_path(reply),
               MOCK_AFTER=shell_path(after),
               MOCK_STOP=shell_path(stop),
               MOCK_INIT_LOG=shell_path(monitor_log),
               MOCK_CORE_INIT_LOG=shell_path(core_log),
               MOCK_INIT_FAIL="0",
               MOCK_CORE_INIT_FAIL="0",
               MOCK_POLICY_LOG=shell_path(log),
               MOCK_POLICY_SNAPSHOT=shell_path(snapshot),
               MOCK_PYTHON=shell_path(sys.executable),
               MOCK_FILTER=shell_path(TESTS / "mock_jsonfilter.py"))
    if os.name == "nt":
        # Git Bash translates Win32 PATH entries before executing the script.
        run["PATH"] = os.pathsep.join([str(t), str(SH.parent), os.environ["PATH"]])
        # Git for Windows ships no flock. Linux tests below exercise the real
        # file descriptor and contend with it from an independent process.
        mock_flock = t / "flock"
        mock_flock.write_bytes(b'#!/bin/sh\n[ "$*" = "-n 9" ]\n')
        mock_flock.chmod(0o755)
    else:
        run["PATH"] = os.pathsep.join([str(t), os.environ["PATH"]])
    if os.environ.get("FLOWLOOM_TEST_REAL_JSONFILTER") == "1":
        assert shutil.which("jsonfilter"), "jsonfilter missing"
        mock_filter.unlink()

    def execute(*args, params=None, expect_ok=True):
        p = subprocess.run([str(SH), str(SCRIPT), *args],
                           input=json.dumps(params if params is not None else {}).encode(),
                           capture_output=True, env=run, timeout=30)
        assert (p.returncode == 0) == expect_ok, (args, p.returncode, p.stdout, p.stderr)
        try:
            return json.loads(p.stdout)
        except ValueError as exc:
            raise AssertionError((args, p.stdout, p.stderr)) from exc

    def call(method, params=None, expect_ok=True):
        return execute("call", method, params=params, expect_ok=expect_ok)

    subprocess.run([str(SH), "-n", str(SCRIPT)], check=True)
    schema = execute("list")
    contract = json.loads((TESTS / "contract.json").read_text(encoding="utf-8"))
    assert set(schema) == set(contract["read"] + contract["write"])
    assert list(schema["configure"]) == contract["configure_params"]
    assert schema["configure"] == {"enabled": False, "interface": "", "profile": "",
                                   "mode": "", "learning": False, "http": False, "detail_rows": ""}
    assert list(schema["records_page"]) == contract["records_page_params"]
    assert type(schema["records_page"]["limit"]) is int
    assert all(type(v) is str for k, v in schema["records_page"].items() if k != "limit")
    assert all(type(schema["configure"][key]) is bool for key in ["enabled", "learning", "http"])
    assert schema["detail"] == {"seconds": 0} and type(schema["detail"]["seconds"]) is int
    assert schema["http_diag"] == {"seconds": 0} and type(schema["http_diag"]["seconds"]) is int
    assert schema["http_samples"] == {}
    assert schema["route"] == {"action": "", "config": ""}
    assert schema["rule_update"] == {"action": ""} and schema["rule_status"] == {}
    wan = t / "mock wan"
    run["FLOWLOOM_WAN_BIN"] = shell_path(wan)
    assert schema["wan_status"] == {} and call("wan_status") == {"supported": False}
    wan.write_bytes(b'#!/bin/sh\n[ "$1" = --status ] && [ "$2" = "$FLOWLOOM_RUNDIR" ] || exit 1\n'
                    b'echo \'{"supported":true,"available":false}\'\n')
    wan.chmod(0o755)
    assert call("wan_status") == {"supported": True, "available": False}
    assert call("rule_status") == {"supported": False}
    assert not call("rule_update", {"action": "check"}, expect_ok=False)["ok"]
    updater = t / "mock updater"
    updater.write_bytes(b'#!/bin/sh\n[ "$#" = 1 ] || exit 2\n'
                        b'printf \'{"action":"%s"}\\n\' "$1"\n')
    updater.chmod(0o755)
    assert call("rule_status") == {"action": "status"}
    for action in contract["rule_actions"]:
        assert call("rule_update", {"action": action}) == {"action": action}
    for action in ["scheduled", "prepare", "status", "check\n", "https://example.invalid/", "", 123]:
        assert not call("rule_update", {"action": action}, expect_ok=False)["ok"]
    assert call("status")["online"] is False
    state = runtime / "status.json"
    records = runtime / "records.json"
    hints = [dict(id="dns", label="疑似 DNS", confidence="port_hint",
                  flows=1, up_bytes="120", down_bytes="250")]
    detail = dict(dst="192.0.2.5", host="example.test", protocol="dns", protocol_confidence="port_hint")
    snapshot_rows = (json.dumps(dict(rows=[detail], evicted=0)) + "\n").encode()
    state.write_bytes((json.dumps(dict(online=True, mode="observe", detail_left=60,
                                        protocols=hints), ensure_ascii=False) + "\n").encode())
    records.write_bytes(snapshot_rows)
    (runtime / "catalog.json").write_text('{"services":[{"id":1001}]}\n')
    assert call("status")["online"] is True
    assert call("status")["protocols"] == hints
    assert call("records")["rows"] == []  # no enabled configuration
    assert not call("detail", {"seconds": 604800}, expect_ok=False)["ok"]
    assert not (runtime / "detail.request").exists()
    run["FLOWLOOM_ICON_ROOT"] = shell_path(t / "offline-icons")
    logos = t / "offline-logos"
    run["FLOWLOOM_LOGO_ROOT"] = shell_path(logos)
    catalogue = {"services": [{"id": 1001}]}
    assert call("catalog") == {**catalogue, "official_icons": False}
    logos.mkdir()
    (logos / "1001.ico").touch()
    assert call("catalog") == {**catalogue, "official_icons": False}
    marker = logos / ".installed"
    marker.touch()
    assert call("catalog") == {**catalogue, "official_icons": True}
    (t / "offline-icons/app").mkdir(parents=True)
    assert call("catalog") == {**catalogue, "official_icons": True, "firmware_icons": True}
    (runtime / "catalog.json").unlink()
    assert call("catalog") == {"services": [], "official_icons": True, "firmware_icons": True}
    marker.unlink()
    assert call("catalog") == {"services": [], "official_icons": False, "firmware_icons": True}
    run["FLOWLOOM_DEVICES_BIN"] = shell_path(t / "missing-collector")
    assert call("devices") == {"devices": []}

    # Missing settings are disabled.  Explicit values remain compatible with
    # existing users and configure now applies the core service immediately.
    assert call("settings")["enabled"] is False
    assert call("interfaces") == {"max": 1, "legacy": True}
    settings.write_bytes(b"enabled=0\r\ninterface=br-lan\r\nprofile=small\r\nmode=observe\r\n"
                         b"learning=0\r\nhttp=0\r\nenabled=true")
    assert call("settings") == dict(enabled=True, interface="br-lan", profile="small",
                                    mode="observe", learning=False, http=False, detail_rows="256", l0=None)
    assert call("records")["rows"][0] == detail
    assert core_log.read_text().splitlines()[-1] == "running daemon"
    # The default service check must use the daemon instance specifically.
    # Neither a live observer nor a malformed procd reply permits access.
    saved_init = run.pop("FLOWLOOM_CORE_INIT")
    service = t / "procd.json"
    run["MOCK_SERVICE"] = shell_path(service)
    ubus = t / "ubus"
    ubus.write_bytes(b'#!/bin/sh\n[ "$*" = \'-S call service list {"name":"flowloom"}\' ] || exit 1\n'
                     b'cat "$MOCK_SERVICE"\n[ "${MOCK_UBUS_FAIL:-0}" = 0 ]\n')
    ubus.chmod(0o755)
    for running in (False, "true", 1, None, True):
        instances = {"observer": {"running": True}, "daemon": {"running": running}}
        service.write_bytes(json.dumps({"flowloom": {"instances": instances}}).encode())
        assert bool(call("records")["rows"]) is (running is True)
    run["MOCK_UBUS_FAIL"] = "1"
    assert call("records")["rows"] == []
    del run["MOCK_UBUS_FAIL"]
    service.write_bytes(b'{"flowloom":{"instances":{"wan":{"running":true}}}}')
    assert call("records")["rows"] == []
    run["FLOWLOOM_CORE_INIT"] = saved_init
    for left in (None, 0, -1, 604801, True, "60"):
        state.write_bytes(json.dumps({"detail_left": left}).encode())
        assert call("records")["rows"] == []
    state.write_bytes(b'{"online":true,"mode":"observe","detail_left":60}\n')
    config = {"enabled": True, "interface": "br-lan", "profile": "small",
              "mode": "observe", "learning": False, "http": True}
    assert call("configure", config)["ok"] is True
    assert core_log.read_text().splitlines()[-1] == "restart"
    assert call("settings") == dict(config, detail_rows="256", l0=None)
    original = settings.read_bytes()
    assert original == b"enabled=1\ninterface=br-lan\nprofile=small\nmode=observe\nlearning=0\nhttp=1\ndetail_rows=256\n"
    disabled = dict(config, enabled=False)
    assert call("configure", disabled)["ok"] is True
    assert core_log.read_text().splitlines()[-1] == "restart"
    assert call("settings")["enabled"] is False
    run["MOCK_CORE_INIT_FAIL"] = "1"
    failed_core = call("configure", config, expect_ok=False)
    assert not failed_core["ok"] and "启动失败" in failed_core["message"]
    assert call("settings")["enabled"] is True
    assert call("records")["rows"] == []
    assert not call("detail", {"seconds": 120}, expect_ok=False)["ok"]
    restore = runtime / "detail.restore"
    restore.write_bytes(b"synthetic\n")
    assert call("detail", {"seconds": 0})["ok"]
    assert not restore.exists()
    assert not records.exists()  # stale snapshots can be cleared offline
    run["MOCK_CORE_INIT_FAIL"] = "0"
    records.write_bytes(snapshot_rows)
    assert call("records")["rows"] == []  # pending stop hides a racing snapshot
    (runtime / "detail.request").rename(runtime / "detail.processing")
    assert call("records")["rows"] == []  # claimed but not yet published
    (runtime / "detail.processing").unlink()
    assert call("records")["rows"][0]["dst"] == "192.0.2.5"
    for key, value in (("enabled", "true"), ("enabled", 2), ("interface", "br-lan\nhttp=0"),
                       ("interface", "br-lan\n"), ("interface", "br-lan\0junk"),
                       ("interface", "br lan"), ("interface", "--rules"),
                       ("interface", "x" * 16), ("profile", "tiny\n"),
                       ("mode", "observe\n"), ("learning", "0"), ("http", 0)):
        assert not call("configure", {**config, key: value}, expect_ok=False)["ok"]
        assert settings.read_bytes() == original
    assert not call("configure", {}, expect_ok=False)["ok"]
    assert settings.read_bytes() == original

    # UI-first upgrades cannot turn on unsupported options. The old six
    # fields remain valid, including after a manual setting was saved.
    for value in (None, True, 256, "auto", "", "32768", "256\n", "256\0", "0256"):
        assert not call("configure", dict(config, detail_rows=value), expect_ok=False)["ok"]
        assert settings.read_bytes() == original
    for bad in ({"max": False}, {"max": "1024"}, {"max": 1023}, {}):
        info.write_bytes(json.dumps(bad).encode())
        assert call("settings")["l0"] is None
    full = {"recommended": 8192, "max": 16384, "total_kib": 4194304,
            "available_kib": 1048576, "row_bytes": 504, "max_interfaces": 4}
    info.write_bytes(json.dumps(full).encode())
    fresh = ROOT / "openwrt/root/etc/config/flowloom.settings"
    topology = t / "interfaces"
    shutil.copyfile(SCRIPT.parent.parent / "flowloom/interfaces", topology)
    topology.chmod(0o755)
    run["FLOWLOOM_INTERFACES_BIN"] = shell_path(topology)
    run["FLOWLOOM_NET"] = shell_path(t / "net")
    run["FLOWLOOM_PROC_NET"] = shell_path(t / "proc")
    for key in ("ip", "ubus", "uci"):
        script = t / key
        script.write_bytes(b"#!/bin/sh\n" + (
            b'[ "$3" = network ] && echo "network.lan.device=br-lan" && echo "network.lan2.device=br-iot"\n'
            if key == "uci" else b"exit 0\n"))
        script.chmod(0o755)
    for idx, link in enumerate(["br-lan", "br-iot", "wan"], 11):
        dev = t / "net" / link
        dev.mkdir(parents=True)
        (dev / "type").write_bytes(b"1\n")
        (dev / "ifindex").write_bytes(f"{idx}\n".encode())
        (dev / "operstate").write_bytes(b"up\n")
    settings.write_bytes(fresh.read_bytes())
    fresh_status = call("settings")
    assert not fresh_status["enabled"] and fresh_status["detail_rows"] == "auto"
    assert fresh_status["interface_default"] is True and fresh_status["interface"] == ""
    assert fresh_status["l0"] == full
    listed = call("interfaces")
    assert listed["max"] == contract["max_interfaces"] and listed["recommended"] == ["br-iot", "br-lan"]
    assert listed["devices"][-1]["role"] == "wan" and listed["devices"][-1]["blocked"]
    multi = dict(config, interface="br-lan,br-iot")
    assert call("configure", multi)["ok"]
    assert call("settings") == dict(multi, interface_default=False, detail_rows="auto", l0=full)
    before = settings.read_bytes()
    for change in [dict(interface="wan"), dict(interface="br-lan,br-lan"), dict(learning=True),
                   dict(interface="invalid"), dict(interface="auto"), dict(interface="")]:
        assert not call("configure", {**multi, **change}, expect_ok=False)["ok"]
        assert settings.read_bytes() == before
    info.unlink()
    assert call("interfaces")["max"] == 1
    assert not call("configure", multi, expect_ok=False)["ok"]
    info.write_bytes(json.dumps(full).encode())
    (t / "net/br-iot/ifindex").unlink()
    assert call("configure", dict(multi, enabled=False))["ok"]  # disappearing topology cannot block stop
    assert not call("configure", multi, expect_ok=False)["ok"]
    for value in contract["detail_rows"]:
        assert call("configure", dict(config, detail_rows=value))["ok"]
        assert call("settings")["detail_rows"] == value
        assert not (runtime / "detail.request").exists()
    low = dict(full, recommended=256, max=256, available_kib=16384)
    info.write_bytes(json.dumps(low).encode())
    for same in [config, dict(config, detail_rows="16384")]:
        assert call("configure", same)["ok"]
        assert call("settings")["detail_rows"] == "16384"
    result = call("configure", dict(config, detail_rows="512"), expect_ok=False)
    assert not result["ok"] and "256" in result["message"]
    assert call("configure", dict(config, detail_rows="auto"))["ok"]
    assert call("configure", config)["ok"]
    assert call("settings")["detail_rows"] == "auto"
    assert not (runtime / "detail.request").exists()

    params = {"cursor": "", "limit": 64, "scope": "all", "ids": "", "clients": "", "query": ""}
    expired = {"ok": False, "error": "expired"}
    denied = {"ok": False, "error": "invalid"}
    assert call("http_samples") == expired  # old daemon
    for seconds in (True, None, 1.5, "300", -1, 1, 299, 301, 604800):
        assert not call("http_diag", {"seconds": seconds}, expect_ok=False)["ok"]
    assert not call("http_diag", {}, expect_ok=False)["ok"]
    assert not page_input.exists()
    reply.write_bytes(b'{"ok":true}\n')
    for seconds, operation in ((300, "start"), (0, "stop")):
        assert call("http_diag", {"seconds": seconds}) == {"ok": True}
        assert page_input.read_text().strip() == operation
    page_input.unlink()
    for reason in ("memory", "active", "unavailable"):
        error = {"ok": False, "error": reason}
        reply.write_bytes(json.dumps(error, separators=(",", ":")).encode())
        assert call("http_diag", {"seconds": 300}) == error
    page_input.unlink()
    window = dict(available=True, epoch="123456-7", left=60, count=1, capacity=64)
    live = dict(online=True, detail_left=0, http_diag=window)
    for overrides in (dict(left=0), dict(left=301), dict(left=True), dict(left="5"), dict(epoch=""),
                      dict(epoch=1), dict(epoch="a\nb"), dict(available=False), dict(available="true")):
        state.write_bytes(json.dumps(dict(live, http_diag=dict(window, **overrides))).encode())
        assert call("http_samples") == expired
    state.write_bytes(json.dumps(dict(live, online=False)).encode())
    assert call("http_samples") == expired
    state.write_bytes(json.dumps(live).encode())
    for change in (dict(http=False), dict(mode="count"), dict(enabled=False)):
        assert call("configure", dict(config, **change))["ok"]
        assert call("http_samples") == expired
        assert call("http_diag", {"seconds": 300}) == {"ok": False, "error": "unavailable"}
    assert not page_input.exists()
    reply.write_bytes(b'{"ok":true}\n')
    assert call("http_diag", {"seconds": 0})["ok"]  # An invalid setting cannot prevent clearing.
    assert call("configure", config)["ok"]
    http_snapshot = dict(ok=True, epoch=window["epoch"], left=59, capacity=64,
                    rows=[dict(host="example.test", client="192.0.2.2", method="HEAD", depth=1, ext="")])
    for invalid in (dict(http_snapshot, epoch="987-6"), dict(http_snapshot, rows={}), expired):
        reply.write_bytes(json.dumps(invalid).encode())
        assert call("http_samples") == expired
    reply.write_bytes(b"x" * 65537)
    assert call("http_samples") == {"ok": False, "error": "unavailable"}
    reply.write_bytes(json.dumps(http_snapshot).encode())
    assert call("http_samples") == http_snapshot
    assert page_input.read_text().strip() == "read"
    for change in (dict(epoch="987-6"), dict(left=0), dict(available=False)):
        state.write_bytes(json.dumps(live).encode())
        after.write_bytes(json.dumps(dict(live, http_diag=dict(window, **change))).encode())
        assert call("http_samples") == expired
    after.unlink()
    page_input.unlink()
    assert not (runtime / "detail.request").exists()
    assert call("records_page", params) == expired  # no epoch on old daemon
    current = {"online": True, "detail_left": 60, "detail_paging": True, "detail_epoch": "test-1"}
    for paging in (False, 1, "true", None):
        state.write_bytes(json.dumps(dict(current, detail_paging=paging)).encode())
        assert call("records_page", params) == expired
    for left in [0, "60", True, -1, 604801]:
        state.write_bytes(json.dumps(dict(current, detail_left=left)).encode())
        assert call("records_page", params) == expired
    for epoch in ("", "test\n", "test\nextra", " test", "test ", "test\t", 1, None):
        state.write_bytes(json.dumps(dict(current, detail_epoch=epoch)).encode())
        assert call("records_page", params) == expired
    state.write_bytes(json.dumps(current).encode())
    for file in ["detail.request", "detail.processing"]:
        (runtime / file).write_bytes(b"0\n")
        assert call("records_page", params) == expired
        (runtime / file).unlink()
    run["MOCK_CORE_INIT_FAIL"] = "1"
    assert call("records_page", params) == expired
    run["MOCK_CORE_INIT_FAIL"] = "0"
    assert not page_input.exists()
    records.unlink()  # the live IPC does not depend on a legacy snapshot
    sample = {"ok": True, "total": 300, "capacity": 512, "evicted": 4, "gap": False,
              "rows": [dict(detail, seq="8801")], "epoch": "test-1", "next": "a:1_b-c.d"}
    reply.write_bytes(json.dumps(sample).encode())
    assert call("records_page", params) == sample
    assert page_input.read_bytes() == b"\n64\nall\n\n\n\n"
    filtered = dict(params, cursor=sample["next"], scope="known", ids="1,22,333",
                    clients="192.0.2.5@11,2001:db8::b@12", query='测试 53 "*$\\n \\r')
    assert call("records_page", filtered) == sample
    assert page_input.read_bytes() == "".join(f"{filtered[k]}\n" for k in contract["records_page_params"]).encode()
    page_input.unlink()
    for field in params:
        assert call("records_page", {k: v for k, v in params.items() if k != field}) == denied
    for field, bad in [("cursor", "a b"), ("cursor", "x" * 161), ("limit", 0), ("limit", 65),
                       ("limit", "64"), ("limit", True), ("scope", "mine"), ("ids", "0"),
                       ("ids", "1,,3"), ("ids", "2,0"), ("ids", "1," * 2048 + "2"),
                       ("clients", "example.test"), ("clients", "1" * 6145),
                       ("query", "中" * 86), ("query", "one\ntwo"), ("query", "\r"),
                       ("cursor", "x\n1\nall\n\n\n"), ("query", "\n"), ("clients", "\n"),
                       ("query", "test\0"), ("query", "test\t"), ("query", None)]:
        assert call("records_page", {**params, field: bad}) == denied, field
    assert not page_input.exists()
    for error in ("expired", "gap"):
        payload = {"ok": False, "error": error}
        reply.write_bytes(json.dumps(payload).encode())
        assert call("records_page", params) == payload
    reply.write_bytes(json.dumps(sample).encode())
    # A stop or a new lease racing the helper must discard the reply.
    after.write_bytes(json.dumps(dict(current, detail_epoch="test-2")).encode())
    assert call("records_page", params) == expired
    after.unlink()
    state.write_bytes(json.dumps(current).encode())
    stop.touch()
    assert call("records_page", params) == expired
    stop.unlink()
    (runtime / "detail.request").unlink()
    records.write_bytes(snapshot_rows)

    for seconds in (604800, 120, 0):
        assert call("detail", {"seconds": seconds})["ok"]
        assert (runtime / "detail.request").read_bytes() == f"{seconds}\n".encode()
    assert not records.exists()
    for seconds in (-1, 604801, True, 1.5, "0"):
        assert not call("detail", {"seconds": seconds}, expect_ok=False)["ok"]
        assert (runtime / "detail.request").read_bytes() == b"0\n"

    cfg = "lan br-lan 192.0.2.0/24\nreserves 24 1000 11000\n"
    policy_config.write_bytes(cfg.encode())
    exact = cfg + '# 测试 "quotes" and literal \\n \\t \\u0000 \\\\ backslash\n\n'
    preview = call("route", {"action": "plan", "config": exact})
    assert preview["ok"] and "default main" in preview["preview"]
    assert snapshot.read_bytes() == exact.encode()
    assert call("policy")["state"]["active"] is True
    assert call("policy")["installed"] is True
    policy.rename(t / "missing policy")
    assert call("policy")["installed"] is False
    (t / "missing policy").rename(policy)
    run["MOCK_POLICY_STATUS_FAIL"] = "1"
    unreadable = call("policy")
    assert unreadable["error"] and unreadable["state"] is None and unreadable["config"] == cfg
    del run["MOCK_POLICY_STATUS_FAIL"]
    assert policy_config.read_bytes() == cfg.encode()
    for bad in (cfg + "\r", cfg + "\x00", cfg + "\x01", 1, False, {}, ""):
        assert not call("route", {"action": "apply", "config": bad}, expect_ok=False)["ok"]
    assert not call("route", {"action": "apply\n", "config": cfg}, expect_ok=False)["ok"]
    assert policy_config.read_bytes() == cfg.encode()

    if os.name == "posix":
        import fcntl
        with (runtime / "route.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            calls_before = log.read_bytes()
            for action in ("apply", "stop"):
                result = call("route", {"action": action, "config": exact}, expect_ok=False)
                assert not result["ok"] and "正在进行" in result["message"]
                assert policy_config.read_bytes() == cfg.encode()
            assert "stop " not in log.read_bytes()[len(calls_before):].decode()
            assert call("route", {"action": "plan", "config": exact})["ok"]

    # Failed validation/reload/apply must never replace the persisted policy.
    for stage in ("CHECK", "RELOAD", "APPLY"):
        run["MOCK_POLICY_ACTIVE"] = "0" if stage == "APPLY" else "1"
        key = f"MOCK_POLICY_{stage}_FAIL"
        run[key] = "1"
        failed = call("route", {"action": "apply", "config": exact}, expect_ok=False)
        assert failed["ok"] is False
        assert policy_config.read_bytes() == cfg.encode()
        assert log.read_text(encoding="utf-8").splitlines()[-1].startswith(stage.lower() + " ")
        del run[key]
    assert not monitor_log.exists()
    for active, operation in (("0", "apply"), ("1", "reload")):
        run["MOCK_POLICY_ACTIVE"] = active
        assert call("route", {"action": "apply", "config": exact})["ok"]
        assert policy_config.read_bytes() == exact.encode()
        assert log.read_text(encoding="utf-8").splitlines()[-1].startswith(operation + " ")
        assert call("policy")["config"] == exact
    assert monitor_log.read_text().splitlines() == ["start", "start"]
    run["MOCK_INIT_FAIL"] = "1"
    partial = call("route", {"action": "apply", "config": cfg}, expect_ok=False)
    assert not partial["ok"] and "策略已重载" in partial["message"] and "监控启动失败" in partial["message"]
    assert policy_config.read_bytes() == cfg.encode()
    # Stopping must use the controller journal, even when the editable file
    # has been removed or malformed.
    policy_config.write_text("this is intentionally malformed\n", encoding="utf-8")
    partial = call("route", {"action": "stop", "config": ""}, expect_ok=False)
    assert not partial["ok"] and "接管已停止" in partial["message"] and "监控停止失败" in partial["message"]
    run["MOCK_INIT_FAIL"] = "0"
    assert call("route", {"action": "stop", "config": ""})["ok"]
    assert monitor_log.read_text().splitlines()[-3:] == ["start", "stop monitor", "stop monitor"]
    assert log.read_text(encoding="utf-8").splitlines()[-1] == "stop "
    run["MOCK_POLICY_ACTIVE"] = "0"
    run["MOCK_INIT_FAIL"] = "start"
    failed = call("route", {"action": "apply", "config": exact}, expect_ok=False)
    assert "监控启动失败" in failed["message"] and "已撤销" in failed["message"]
    assert log.read_text(encoding="utf-8").splitlines()[-1] == "stop "
    assert monitor_log.read_text().splitlines()[-2:] == ["start", "stop monitor"]
    run["MOCK_POLICY_STOP_FAIL"] = "1"
    failed = call("route", {"action": "apply", "config": exact}, expect_ok=False)
    assert "撤销失败" in failed["message"]
    before = monitor_log.read_bytes()
    failed = call("route", {"action": "stop", "config": ""}, expect_ok=False)
    assert "停止失败" in failed["message"] and monitor_log.read_bytes() == before
    del run["MOCK_POLICY_STOP_FAIL"]
    run["MOCK_INIT_FAIL"] = "0"
    policy_config.unlink()
    assert call("policy")["error"]
    run["MOCK_POLICY_BUSY_ONCE"] = "stop"
    assert call("route", {"action": "stop", "config": ""})["ok"]
    assert log.read_text(encoding="utf-8").splitlines()[-2:] == ["stop ", "stop "]
    assert (t / "policy.log.busy").exists()
    monitor.unlink()
    assert not call("route", {"action": "apply", "config": exact}, expect_ok=False)["ok"]
    assert not policy_config.exists()
    assert not list(t.glob("*.tmp.*")) and not list(runtime.glob("rpc-policy.*"))
    print("rpc backend runtime ok")
