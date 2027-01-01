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
                                   "mode": "", "learning": False, "http": False}
    assert all(type(schema["configure"][key]) is bool for key in ["enabled", "learning", "http"])
    assert schema["detail"] == {"seconds": 0} and type(schema["detail"]["seconds"]) is int
    assert schema["route"] == {"action": "", "config": ""}
    assert call("status")["online"] is False
    state = runtime / "status.json"
    records = runtime / "records.json"
    snapshot_rows = b'{"rows":[{"dst":"192.0.2.5"}],"evicted":0}\n'
    state.write_bytes(b'{"online":true,"mode":"observe","detail_left":60}\n')
    records.write_bytes(snapshot_rows)
    (runtime / "catalog.json").write_text('{"services":[{"id":1001}]}\n')
    assert call("status")["online"] is True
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
    settings.write_text("enabled=true\ninterface=br-lan\nprofile=small\nmode=observe\nlearning=0\nhttp=0\n")
    assert call("settings")["enabled"] is True
    assert call("records")["rows"][0]["dst"] == "192.0.2.5"
    assert core_log.read_text().splitlines()[-1] == "running daemon"
    for left in (None, 0, -1, 604801, True, "60"):
        state.write_bytes(json.dumps({"detail_left": left}).encode())
        assert call("records")["rows"] == []
    state.write_bytes(b'{"online":true,"mode":"observe","detail_left":60}\n')
    config = {"enabled": True, "interface": "br-lan", "profile": "small",
              "mode": "observe", "learning": False, "http": True}
    assert call("configure", config)["ok"] is True
    assert core_log.read_text().splitlines()[-1] == "restart"
    assert call("settings") == config
    original = settings.read_bytes()
    assert original == b"enabled=1\ninterface=br-lan\nprofile=small\nmode=observe\nlearning=0\nhttp=1\n"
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
    assert call("detail", {"seconds": 0})["ok"]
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
