#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Exercise the production icon installer in a temporary tree without SSH or artwork."""
import hashlib
import json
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
manifest = json.loads(installer.build_icons.MANIFEST.read_text(encoding="utf-8"))
catalogue = installer.build_icons.sources(manifest)
previous = {row["file"]: row["previous"] for row in manifest["apps"] if "previous" in row}
added = [row["file"] for row in manifest["apps"] if row.get("added")]
assert "2100.png" in added
full_command = installer.remote_command(archive, len(catalogue), previous, added)
bootstrap, payload = installer.transfer(full_command, archive)
assert len(bootstrap) < 512 and payload == full_command.encode("ascii") + archive
assert len(subprocess.list2cmdline(installer.ssh_command("root@router", bootstrap))) < 1024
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

    def streamed(damage=None):
        # Model a full-length exec rejection by allowing only the bootstrap
        # in argv. Use the real catalogue's long case list and synthetic files.
        local = full_command.replace("/www", "./www").replace("/tmp/", "./")
        header, data = installer.transfer(local, archive)
        header = header.replace("/tmp/", "./")
        if damage == "prefix":
            # The altered prefix would leave a marker if it ever ran.
            data = b"touch executed\n" + data[15:]
        elif damage == "truncated":
            data = data[:100]
        elif damage == "archive":
            data = data[:-1]
        result = subprocess.run([str(sh), "-c", header], cwd=work, env=env,
                                input=data, capture_output=True, timeout=20)
        assert (result.returncode == 0) == (damage is None), (result.stdout, result.stderr)
        assert not list(work.glob("flowloom-script.*")) and not (work / "executed").exists()
        assert not any(f.name.startswith((".flowloom-", "flowloom-icons.")) for f in assets.iterdir())

    for corruption in ("prefix", "truncated", "archive"):
        streamed(corruption)
        assert not logos.exists()
    streamed()
    assert snapshot() == {**images, ".installed": b""}
    for name in snapshot():
        (logos / name).unlink()
    logos.rmdir()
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
    # Two originals changed format. An upgrade adds files without replacing
    # anything. A retry may encounter a verified subset of the additions.
    additions = {"2001.png": b"new PNG", "test-brand.ico": b"new ICO"}
    upgrade = installer.make_archive(additions)
    history = {new: {"file": old, "sha256": hashlib.sha256(images[old]).hexdigest()}
               for old, new in zip(images, additions)}
    change = installer.remote_command(upgrade, len(additions), history)
    for bad in ({"file": "2001.png", "sha256": "1" * 64},
                {"file": "2002.ico", "sha256": "1" * 64},
                {"file": "../2001.ico", "sha256": "1" * 64},
                {"file": "2001.ico", "sha256": "x" * 64}):
        try:
            installer.remote_command(upgrade, len(additions), {"2001.png": bad})
            raise AssertionError(bad)
        except ValueError:
            pass
    run(data=upgrade[:800], script=change)
    assert snapshot() == complete
    for name in (".installed", "2001.ico", "2001.png", ".private"):
        file = logos / name
        file.write_bytes(b"damage")
        damaged = snapshot()
        run(data=upgrade, script=change)
        assert snapshot() == damaged
        if name in complete:
            file.write_bytes(complete[name])
        else:
            file.unlink()
    test_link = logos / "2001.png"
    try:
        test_link.symlink_to(logos / "2001.ico")
    except OSError:
        if os.name != "nt":
            raise
    else:
        run(data=upgrade, script=change)
        assert test_link.is_symlink()
        test_link.unlink()
    for interrupt in ("return 1", "kill -TERM $$"):
        hook = 'ln() { if [ -f logos/2001.png ]; then ' + interrupt + '; fi; command ln "$@"; }'
        run(data=upgrade, script=change, hook=hook)
        assert snapshot() == complete
    assert b"upgraded" in run(data=upgrade, script=change, success=True)
    assert snapshot() == {**complete, **additions}
    assert b"already installed" in run(data=upgrade, script=change, success=True)
    (logos / "test-brand.ico").unlink()
    assert b"upgraded" in run(data=upgrade, script=change, success=True)
    assert snapshot() == {**complete, **additions}
    # An entirely new service must work both after an in-place upgrade
    # retaining the previous pack and after a clean install of that release.
    new = {"1127.png": b"new app", "1186.png": b"another app"}
    latest = installer.make_archive({**additions, **new})
    extend = installer.remote_command(latest, len(additions) + len(new), history, new)
    for bad in ("../1127.png", "2001.png"):
        try:
            installer.remote_command(latest, 3, history, [bad])
            raise AssertionError(bad)
        except ValueError:
            pass
    before = snapshot()
    run(data=latest, script=extend, hook="ln() { return 1; }")
    assert snapshot() == before
    assert b"upgraded" in run(data=latest, script=extend, success=True)
    assert snapshot() == {**before, **new}
    assert b"already installed" in run(data=latest, script=extend, success=True)
    (logos / "1127.png").unlink()
    (logos / "2001.ico").unlink()
    run(data=latest, script=extend)  # incomplete older originals
    (logos / "test-brand.png").unlink()
    (logos / "1127.png").write_bytes(b"unverified")
    run(data=latest, script=extend)
    assert (logos / "1127.png").read_bytes() == b"unverified"
    (logos / "1127.png").unlink()
    assert b"upgraded" in run(data=latest, script=extend, success=True)
    assert snapshot() == {".installed": b"", **additions, **new}
    assert b"already installed" in run(data=latest, script=extend, success=True)
    (logos / "1127.png").unlink()
    for name, data in images.items():
        (logos / name).write_bytes(data)
    for name in additions:
        (logos / name).unlink()
    for name in new:
        (logos / name).unlink(missing_ok=True)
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

print("Icon installer verified first install, upgrades, idempotency, bad transfers, interruption and directory safety")
