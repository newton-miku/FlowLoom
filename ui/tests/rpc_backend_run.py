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
    --trace-diag)
        case "$2:$#" in
            start:4)
                [ "$3" = --state-dir ] && [ "$4" = "$FLOWLOOM_RUNDIR" ] || exit 1
                cat >"$MOCK_PAGE_INPUT" ;;
            read:4|stop:4)
                [ "$3" = --state-dir ] && [ "$4" = "$FLOWLOOM_RUNDIR" ] || exit 1
                [ -z "$(cat)" ] || exit 1
                echo "$2" >"$MOCK_PAGE_INPUT" ;;
            read:6)
                [ "$5" = --state-dir ] && [ "$6" = "$FLOWLOOM_RUNDIR" ] || exit 1
                [ -z "$(cat)" ] || exit 1
                echo "$2 $3 $4" >"$MOCK_PAGE_INPUT" ;;
            *) exit 1 ;;
        esac
        if [ -s "$MOCK_AFTER" ]; then cp "$MOCK_AFTER" "$FLOWLOOM_RUNDIR/status.json"; fi
        cat "$MOCK_REPLY" ;;
    --http-diag)
        [ "$#" = 4 ] && [ "$3" = --state-dir ] && [ "$4" = "$FLOWLOOM_RUNDIR" ] || exit 1
        [ -z "$(cat)" ] || exit 1
        echo "$2" >"$MOCK_PAGE_INPUT"
        if [ -s "$MOCK_AFTER" ]; then cp "$MOCK_AFTER" "$4/status.json"; fi
        cat "$MOCK_REPLY" ;;
    --records-page|--history|--visits)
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
    assert list(schema["history"]) == contract["history_params"]
    assert list(schema["visits"]) == contract["visits_params"]
    for method in ("records_page", "history", "visits"):
        for k, v in schema[method].items():
            assert type(v) is (int if k in ("since", "until", "limit") else str)
    assert all(type(schema["configure"][key]) is bool for key in ["enabled", "learning", "http"])
    assert schema["detail"] == {"seconds": 0} and type(schema["detail"]["seconds"]) is int
    assert schema["http_diag"] == {"seconds": 0} and type(schema["http_diag"]["seconds"]) is int
    assert schema["http_samples"] == {}
    assert list(schema["trace_diag"]) == contract["trace_diag_params"]
    assert list(schema["trace_samples"]) == contract["trace_samples_params"]
    assert schema["trace_diag"] == {"seconds": 0, "mode": "", "client": "", "port": 0}
    assert schema["trace_samples"] == {"epoch": "", "before": 0}
    assert all(type(v) is int for v in (schema["trace_diag"]["seconds"], schema["trace_diag"]["port"],
                                        schema["trace_samples"]["before"]))
    assert schema["route"] == {"action": "", "config": ""}
    assert schema["rule_update"] == {"action": ""} and schema["rule_status"] == {}
    assert list(schema["rule_upload"]) == contract["rule_upload_params"]
    assert schema["rule_upload"] == {"session": "", "offset": 0, "size": 0, "data": ""}
    assert all(type(schema["rule_upload"][key]) is int for key in ("offset", "size"))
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
    for action in ["scheduled", "prepare", "status", "upload", "install", "check\n", "https://example.invalid/", "", 123]:
        assert not call("rule_update", {"action": action}, expect_ok=False)["ok"]
    # The updater exclusively owns verification and activation. Only the
    # bounded session ID and length can appear on its command line.
    updater.write_bytes(b"""#!/bin/sh
set -eu
[ "$#" = 3 ] && [ -z "$(cat)" ] || exit 2
cd "$FLOWLOOM_RUNDIR"
case "$1" in
  upload)
    [ "$(wc -c <rules-rpc-upload.part)" -eq "$3" ] || exit 2
    mv rules-rpc-upload.part incoming
    echo "$2 $3" >pending ;;
  install)
    if [ ! -f pending ] || [ "$(cat pending)" != "$2 $3" ]; then
      echo '{"ok":false,"message":"no matching preview"}'; exit 0
    fi
    mv pending installed ;;
  *) exit 2 ;;
esac
echo '{"ok":true,"message":"queued"}'
""")
    payload = bytes(range(256)) * 64 + b"\n\\\0"
    start = dict(session="0a" * 16, size=len(payload), offset=0, data=payload[:8192].hex())
    next_block = dict(start, offset=8192, data=payload[8192:16384].hex())
    last = dict(start, offset=16384, data=payload[16384:].hex())
    confirm = dict(start, offset=len(payload), data="")
    incoming, pending, installed = (runtime / name for name in ("incoming", "pending", "installed"))
    part = runtime / "rules-rpc-upload.part"
    for bad in [next_block, last, confirm, dict(start, offset=-1), dict(start, size=0),
                dict(start, size=1049345), dict(start, offset="0"), dict(start, size=True),
                dict(start, session="A"*32), dict(start, session="a"*33), dict(start, session="a"*31),
                dict(start, session="../outside"), dict(start, data="a"*16385), dict(start, data=""),
                dict(start, data="a"*16383), dict(start, data="0"*16383+"A"), dict(start, data="0"*16383+"\0")]:
        assert call("rule_upload", bad)["ok"] is False
    assert not part.exists()
    assert call("rule_upload", start) == dict(ok=True, next=8192, submitted=False)
    for bad in [start, last, dict(next_block, session="b"*32), dict(next_block, size=20000)]:
        assert call("rule_upload", bad)["ok"] is False
        assert part.read_bytes() == payload[:8192]
    assert call("rule_upload", next_block) == dict(ok=True, next=16384, submitted=False)
    assert not pending.exists()
    assert call("rule_upload", last) == dict(ok=True, next=len(payload), submitted=True)
    assert incoming.read_bytes() == payload and not part.exists() and not installed.exists()
    assert pending.read_text().strip() == f"{start['session']} {len(payload)}"
    for bad in [last, dict(confirm, session="b"*32), dict(confirm, size=999, offset=999)]:
        assert call("rule_upload", bad)["ok"] is False
    assert call("rule_upload", confirm) == dict(ok=True, next=len(payload), submitted=True)
    assert installed.exists() and not pending.exists()
    assert call("rule_upload", confirm)["ok"] is False
    single = dict(start, session="c"*32, size=8192)
    assert call("rule_upload", single) == dict(ok=True, next=8192, submitted=True)
    assert incoming.read_bytes() == payload[:8192]
    assert call("rule_upload", dict(start, session="d"*32))["ok"] is True
    (runtime / "rules-rpc-upload.meta").write_bytes(("d"*32 + " 16387 1\n").encode())
    assert call("rule_upload", dict(next_block, session="d"*32))["ok"] is False
    print("rpc upload chunk and confirmation checks passed", flush=True)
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
    trace = dict(seconds=60, mode="udp", client="192.0.2.15", port=0)
    assert call("trace_samples") == expired
    unavailable = dict(ok=False, error="unavailable")
    for key, values in [
            ("seconds", [True, 1, -1, 59, 61, 300, "60"]),
            ("mode", ["", 1, "UDP", "http\n", "all", "https"]),
            ("client", ["", 1, "0.0.0.0", "0.0.0.1", "224.0.0.1", "255.255.255.255", "192.0.2.256",
                        "00.0.0.1", "192.0.2.1/24", "192.0.2.1\n", "192.0.2.1\0x", "192.0.2.1;id", "::", "::0",
                        "1:2:3:4:5:6:7", "1:2:3:4:5:6:7:8:9", "1::2::3", "1:::3", "ff02::1", "fe80::1%eth0"]),
            ("port", ["53", True, -1, 65536, 443, 853, 1194, 4433, 4500, 5349, 8443, 8853, 41641, 51820])]:
        for bad in values:
            assert call("trace_diag", dict(trace, **{key: bad})) == denied, (key, bad)
    for change in (dict(mode="http", port=80), dict(mode="http", port=53)):
        assert call("trace_diag", dict(trace, **change)) == denied
    assert not page_input.exists()
    reply.write_bytes(b'{"ok":true}\n')
    for addr, mode, port in [("127.0.0.1", "http", 0), ("192.0.2.1", "udp", 53), ("::1", "udp", 123),
                              ("2001:db8::2", "both", 65535), ("::ffff:192.0.2.3", "udp", 3478),
                              ("2001:db8:1:2:3:4:5:6", "udp", 0)]:
        assert call("trace_diag", dict(trace, client=addr, mode=mode, port=port)) == {"ok": True}, addr
        assert page_input.read_bytes() == f"{mode}\n{addr}\n{port}\n".encode()
    for reason in ("active", "invalid", "memory", "udp_unavailable", "unavailable"):
        error = {"ok": False, "error": reason}
        reply.write_bytes(json.dumps(error, separators=(",", ":")).encode())
        assert call("trace_diag", trace) == error
    page_input.unlink()
    for change in (dict(mode="count"), dict(enabled=False)):
        assert call("configure", dict(config, **change))["ok"]
        assert call("trace_diag", trace) == unavailable
    assert call("configure", dict(config, http=False))["ok"]
    assert call("trace_diag", dict(trace, mode="both")) == unavailable
    assert not page_input.exists()
    reply.write_bytes(b'{"ok":true}\n')
    assert call("trace_diag", trace)["ok"]
    assert call("trace_diag", {"seconds": 0})["ok"] and page_input.read_text().strip() == "stop"
    page_input.unlink()
    trace_window = dict(available=True, epoch="12345-42", http_available=False, left=58, count=20, capacity=128)
    session = dict(online=True, detail_left=0, trace_diag=trace_window)
    state.write_bytes(json.dumps(session).encode())
    page = dict(ok=True, epoch=trace_window["epoch"], mode="udp", client=trace["client"], port=0,
                left=57, capacity=128, count=20, next=0, http_capacity=0, udp_capacity=128,
                http_evicted=0, udp_evicted=0, udp_dequeued=21, udp_rejected=1, udp_limited=0,
                udp_dropped=0, rows=[])
    reply.write_bytes(json.dumps(page).encode())
    cursor = {"epoch": trace_window["epoch"], "before": 5}
    for change in (dict(before=0), dict(before=True), dict(before=-1), dict(before="1"),
                   dict(epoch=""), dict(epoch="1-2-3"), dict(epoch="test"), dict(epoch="-2"),
                   dict(epoch="1-2\n"), dict(epoch="1-2\0")):
        assert call("trace_samples", dict(cursor, **change)) == denied, change
    assert call("trace_samples", dict(cursor, epoch="12345-43")) == dict(ok=False, error="stale")
    assert not page_input.exists()
    assert call("trace_samples", {"epoch": "", "before": 0}) == page
    assert page_input.read_text().strip() == "read"
    assert call("trace_samples", cursor) == page
    assert page_input.read_text().strip() == "read 12345-42 5"
    for change in (dict(mode="both"), dict(client="0.0.0.0"), dict(capacity=256), dict(left=0),
                   dict(left=61), dict(next=-2), dict(rows=0), dict(epoch="1-2"), dict(http_capacity=1),
                   dict(http_evicted=-1), dict(udp_evicted="0"), dict(udp_capacity=0), dict(count=129),
                   dict(udp_dequeued=False), dict(udp_rejected=-1), dict(udp_limited="1"), dict(udp_dropped=True),
                   dict(mode="http", http_capacity=128, udp_capacity=0)):
        reply.write_bytes(json.dumps(dict(page, **change)).encode())
        assert call("trace_samples") == expired, change
    reply.write_bytes(b"x" * 65537)
    assert call("trace_samples") == unavailable
    reply.write_bytes(json.dumps(page).encode())
    for change in (dict(epoch="1-2"), dict(available=False), dict(left=0), dict(left=61), dict(left="5")):
        state.write_bytes(json.dumps(session).encode())
        after.write_bytes(json.dumps(dict(session, trace_diag=dict(trace_window, **change))).encode())
        assert call("trace_samples", cursor) == expired, change
    after.unlink()
    page_input.unlink()
    assert call("configure", config)["ok"]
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
    assert page_input.read_bytes() == "".join(f"{filtered[k]}\n" for k in contract["records_page_params"][:6]).encode()
    wide = ",".join(str(i) for i in range(3001, 5049))
    assert call("records_page", dict(filtered, ids=wide)) == sample
    assert page_input.read_bytes().splitlines()[3] == wide.encode()
    assert call("records_page", dict(filtered, ids=wide + ",1")) == denied
    timed = dict(filtered, since=1700002800, until=1700006400)
    assert call("records_page", timed) == sample
    assert page_input.read_bytes() == "".join(f"{timed[k]}\n" for k in contract["records_page_params"]).encode()
    params_hist = dict(period="24h", since=0, until=0, scope="known", ids="22", clients=filtered["clients"])
    result_hist = dict(params_hist, ok=True, epoch=current["detail_epoch"], total={}, rows=[], services=[])
    reply.write_bytes(json.dumps(result_hist).encode())
    assert call("history", params_hist) == result_hist
    assert page_input.read_bytes() == "".join(f"{params_hist[k]}\n" for k in contract["history_params"]).encode()
    hours = dict(params_hist, period="hours", since=1700002800, until=1700006400)
    result_hours = dict(result_hist, **hours)
    reply.write_bytes(json.dumps(result_hours).encode())
    assert call("history", hours) == result_hours
    visits = dict(hours, cursor="test-1:8")
    events = dict(hours, epoch=current["detail_epoch"], ok=True, gap=False, next="", rows=[])
    reply.write_bytes(json.dumps(events).encode())
    assert call("visits", visits) == events
    assert page_input.read_bytes() == "".join(f"{visits[k]}\n" for k in contract["visits_params"]).encode()
    for cursor_value in [1, "a b", "\n", "c" * 161, None]:
        assert call("visits", dict(visits, cursor=cursor_value)) == denied
    assert call("visits", dict(visits, ids="32")) == expired
    for change in [dict(epoch="test-2"), dict(clients=""), dict(scope="all"), dict(ids=""),
                   dict(services=0), dict(rows={}), dict(period="7d")]:
        reply.write_bytes(json.dumps(dict(result_hours, **change)).encode())
        assert call("history", hours) == expired, change
    reply.write_bytes(json.dumps(result_hours).encode())
    after.write_bytes(json.dumps(dict(current, detail_epoch="test-2")).encode())
    assert call("history", hours) == expired
    after.unlink()
    state.write_bytes(json.dumps(current).encode())
    page_input.unlink()
    for change in (dict(period="all"), dict(period="today"), dict(scope="x"), dict(scope="all\n"),
                   dict(clients="10.0.0.1\n"), dict(ids="2,0"), dict(since=1700002801),
                   dict(until=1700006401), dict(since=0, until=0)):
        assert call("history", dict(hours, **change)) == denied, change
    for change in (dict(since=None), dict(since="1"), dict(since=True), dict(until=1),
                   dict(since=0), dict(since=-1), dict(until=1700611200)):
        assert call("history", dict(hours, **change)) == denied, change
        assert call("records_page", dict(timed, **change)) == denied, change
    assert not page_input.exists()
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
