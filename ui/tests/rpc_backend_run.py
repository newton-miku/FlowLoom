#!/usr/bin/env python3
from pathlib import Path
import json, os, shutil, subprocess, tempfile

ROOT = Path(__file__).resolve().parents[2]
script = ROOT / "openwrt/root/usr/libexec/rpcd/flowloom"
mock = ROOT / "ui/tests/mock_policy.sh"
if os.name == "nt":
    sh = Path(r"C:\Program Files\Git\usr\bin\sh.exe")
    if not sh.exists():
        sh = Path(shutil.which("sh") or "")
else:
    sh = Path(shutil.which("sh") or "")
assert sh.is_file(), f"POSIX shell not found: {sh}"

td = None
t = None
try:
    # Keep fixtures below the tracked test tree so a clean checkout does not
    # depend on the ignored `.local` workspace directory being present.
    td = tempfile.mkdtemp(prefix=".rpc-runtime-", dir=str(ROOT / "ui/tests"))
    t = Path(td)
    (t/"run").mkdir(parents=True)
    # Git checkouts on Windows may not preserve executable bits. The rpcd
    # backend executes the policy helper directly, so make the test fixture
    # executable on every platform.
    mock.chmod(0o755)
    # Use absolute paths because rpcd is launched through a shell whose working
    # directory is not guaranteed to be the repository root.  A relative mock
    # path made policy_status silently fall back to inactive state.
    mock = mock.resolve()
    policy_config = (t / "flowloom.policy").resolve()
    policy_config.write_text("lan br-lan 192.0.2.0/24\nreserves 24 1000 11000\n")
    def shell_path(path):
        # Git Bash does not understand native drive paths received through
        # environment variables. Convert only fixture paths, keeping the
        # invocation itself portable for both native and POSIX runners.
        if os.name != "nt":
            return str(path)
        # The shell is invoked from a Windows Python process, but Git Bash
        # does not see the same MSYS mount when a Windows path is exported via
        # the environment. Use the POSIX path relative to the repository.
        return "/e/Project/FlowLoom/" + str(path.relative_to(ROOT)).replace("\\", "/")
    run = dict(os.environ,
               PATH="/usr/bin:/bin",
               FLOWLOOM_RUNDIR=shell_path((t / "run").resolve()),
               FLOWLOOM_SETTINGS=shell_path((t / "flowloom.settings").resolve()),
               FLOWLOOM_POLICY_CONFIG=shell_path(policy_config),
               FLOWLOOM_POLICY_BIN=shell_path(mock))
    (t/"run/status.json").write_text('{"online":true,"mode":"observe"}\n')
    (t/"run/records.json").write_text('{"rows":[{"dst":"1.1.1.1"}],"evicted":0}\n')
    (t/"run/catalog.json").write_text('{"services":[{"id":1001}]}\n')
    def call(method, params=None, expect_ok=True):
        p = subprocess.run([str(sh), str(script), "call", method],
                           input=(json.dumps(params) if params else "").encode(),
                           capture_output=True, env=run)
        if expect_ok:
            assert p.returncode == 0, (method, p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace"))
        else:
            assert p.returncode != 0, (method, p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace"))
        try:
            return json.loads(p.stdout.decode("utf-8"))
        except Exception:
            raise AssertionError((method, dict(k=run.get('FLOWLOOM_RUNDIR'), s=(t/'run/status.json').exists()), p.stdout, p.stderr))
    status = call("status")
    assert status.get("online") is True, (status, run.get("FLOWLOOM_RUNDIR"), list((t/"run").iterdir()), str(script), str(sh))
    assert call("records")["rows"][0]["dst"] == "1.1.1.1"
    assert call("catalog")["services"][0]["id"] == 1001
    assert call("configure", {"enabled": True, "interface": "br-lan", "profile": "small", "mode": "observe", "learning": False, "http": True})["ok"] is True
    assert call("settings") == {"enabled": True, "interface": "br-lan", "profile": "small", "mode": "observe", "learning": False, "http": True}
    assert call("detail", {"seconds": 120})["ok"] is True
    assert (t/"run/detail.request").read_text() == "120\n"
    cfg = "lan br-lan 192.0.2.0/24\nreserves 24 1000 11000\n"
    log = t / "policy.log"
    run["MOCK_POLICY_LOG"] = str(log)
    out = call("route", {"action":"plan", "config":cfg})
    assert out["ok"] and "default main" in out["preview"]
    # The shell fallback must decode JSON \n escapes before invoking the
    # policy compiler. The mock records the temporary file's contents.
    assert "reserves 24 1000 11000" in (t / "policy.log").read_text()
    assert call("policy")["state"]["active"] is True
    # An active policy must reload before the persistent config is replaced.
    # A failed reload must leave the last known-good file untouched.
    original = policy_config.read_text()
    run["MOCK_POLICY_RELOAD_FAIL"] = "1"
    failed = call("route", {"action": "apply", "config": cfg + "# changed\n"}, expect_ok=False)
    assert failed["ok"] is False and "重载失败" in failed["message"]
    assert policy_config.read_text() == original
    assert "reload" in log.read_text()
    run["MOCK_POLICY_RELOAD_FAIL"] = "0"
    applied = call("route", {"action": "apply", "config": cfg + "# changed\n"})
    assert applied["ok"] is True
    assert "# changed" in policy_config.read_text()
    assert "reload" in log.read_text()
    stopped = call("route", {"action": "stop", "config": ""})
    assert stopped["ok"] is True
    assert any(line.startswith("stop ") and line.strip() != "stop" for line in log.read_text().splitlines())
    print("rpc backend runtime ok")
finally:
    if t is not None:
        shutil.rmtree(t, ignore_errors=True)
