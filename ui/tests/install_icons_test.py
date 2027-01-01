#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Exercise the production icon installer in a temporary tree without SSH or artwork."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import install_icons as installer

sh = Path(shutil.which("sh") or "")
if os.name == "nt" and not sh.is_file():
    sh = Path(shutil.which("git")).resolve().parents[1] / "usr/bin/sh.exe"
assert sh.is_file(), "POSIX shell required"
env = dict(os.environ)
env["PATH"] = os.pathsep.join((str(sh.parent), env["PATH"]))
images = {"2001.ico": b"synthetic\x00one", "test-brand.png": b"synthetic\ntwo"}
archive = installer.make_archive(images)
assert archive == installer.make_archive(dict(reversed(list(images.items()))))
command = installer.remote_command(archive, len(images))
args = installer.ssh_command("root@router", command)
assert args[-3:] == ["--", "root@router", command]
assert "StrictHostKeyChecking=yes" in args
for unsafe in ("-oProxyCommand=bad", "root@-o", "root@example -p22", "", "user@router\n"):
    try:
        installer.ssh_command(unsafe, command)
        raise AssertionError(unsafe)
    except ValueError:
        pass
for name in ("../1.png", "/img.jpg", "a/b.ico", ".installed", "*.png"):
    try:
        installer.make_archive({name: b"bad"})
        raise AssertionError(name)
    except ValueError:
        pass

with tempfile.TemporaryDirectory(prefix="flowloom installer ") as temp:
    work = Path(temp)
    assets = work / "www/luci-static/resources/flowloom"
    assets.mkdir(parents=True)
    (assets / "icons.js").touch()
    logos = assets / "logos"

    def run(data=archive, success=False, script=command, hook=""):
        # Keep both the simulated web root and transfer files in the sandbox.
        assert script.count("/www") == script.count("/tmp/") == 1
        local = script.replace("/www", "./www").replace("/tmp/", "./")
        result = subprocess.run([str(sh), "-c", hook + "\n" + local], cwd=work,
                                env=env, input=data, capture_output=True, timeout=20)
        assert (result.returncode == 0) == success, (result.returncode, result.stdout, result.stderr)
        assert not any(f.name.startswith('.flowloom-') or f.name.startswith('flowloom-icons.') for f in assets.iterdir()), (list(assets.iterdir()), result.stderr)
        return result.stdout

    def snapshot():
        return {p.name: p.read_bytes() for p in logos.iterdir()}

    run(data=archive[:800])
    assert not logos.exists()
    run(success=True)
    complete = {**images, ".installed": b""}
    assert snapshot() == complete
    assert b"already installed" in run(success=True)
    run(data=b"bad stream")
    run(hook="tar() { return 1; }")
    run(hook="tar() { kill -TERM $$; }")
    damaged = archive.replace(images["2001.ico"], b"x" * len(images["2001.ico"]))
    run(data=damaged, script=installer.remote_command(damaged, len(images)))
    assert snapshot() == complete
    extra = logos / ".private"
    extra.write_bytes(b"unrelated")
    run()
    assert snapshot() == {**complete, extra.name: b"unrelated"}
    extra.unlink()
    (logos / "2001.ico").write_bytes(b"old version")
    old = snapshot()
    run()
    assert old == snapshot()
    for name in old:
        (logos / name).unlink()
    run(hook="mv() { return 1; }")
    assert logos.is_dir() and not snapshot()
    run(hook="mv() { kill -TERM $$; }")
    assert logos.is_dir() and not snapshot()
    run(success=True)
    assert snapshot() == complete
    previous = work / "previous"
    logos.rename(previous)
    logos.write_bytes(b"unrelated file")
    run()
    assert logos.read_bytes() == b"unrelated file"
    logos.unlink()
    try:
        logos.symlink_to(previous, target_is_directory=True)
    except OSError:
        if os.name != "nt":
            raise
        print("Windows does not allow symlink creation, checked on Linux in CI")
    else:
        run()
        assert logos.is_symlink() and snapshot() == complete
        logos.unlink()
        previous.rename(logos)
        (logos / "2001.ico").unlink()
        (logos / "2001.ico").symlink_to(logos / "test-brand.png")
        run()
        assert (logos / "2001.ico").is_symlink()

print("Icon installer verified first install, idempotency, bad transfers, interruption and directory safety")
