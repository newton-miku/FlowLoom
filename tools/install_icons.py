#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Prepare a verified local icon pack, optionally installing it over SSH."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

import build_icons


def make_archive(artwork):
    if not artwork:
        raise ValueError("empty icon pack")
    output = io.BytesIO()
    manifest = []
    with tarfile.open(fileobj=output, mode="w", format=tarfile.USTAR_FORMAT) as archive:
        def add(name, data):
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            archive.addfile(info, io.BytesIO(data))

        for name, data in sorted(artwork.items()):
            if not build_icons.FILENAME.fullmatch(name):
                raise ValueError(f"unsafe icon filename {name!r}")
            manifest.append(f"{hashlib.sha256(data).hexdigest()}  {name}\n")
            add(name, data)
        add("MANIFEST.sha256", "".join(manifest).encode("ascii"))
    return output.getvalue()


# This script runs only when explicitly passed to SSH. There is no remote
# path parameter. Never move or remove a previous installation. Validate the
# whole stream before extracting, then verify files before publishing.
INSTALL = r"""set -eu
umask 077
unset CDPATH
for part in /www luci-static resources flowloom; do
    [ -d "$part" ] && [ ! -L "$part" ] || exit 1
    cd "$part"
done
[ -f icons.js ] && [ ! -L icons.js ] || exit 1
lock=.flowloom-icon-install
mkdir "$lock" || exit 1
incoming=
stage=
empty=0
adding=
cleanup() {
    set +e
    # Only unlink names we created, and only if they still point to our
    # own staged inode. Existing originals are never renamed or removed.
    for f in $adding; do
        if [ ! -L logos ] && [ ! -L "logos/$f" ] && [ "logos/$f" -ef "$stage/$f" ]; then
            rm -f "logos/$f"
        fi
    done
    if [ "$empty" = 1 ] && [ ! -e logos ] && [ ! -L logos ]; then mkdir logos; fi
    if [ -n "$incoming" ]; then rm -f "$incoming"; fi
    if [ -n "$stage" ]; then rm -rf "$stage"; fi
    rmdir "$lock"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
incoming=$(mktemp /tmp/flowloom-icons.XXXXXX)
cat > "$incoming"
digest=$(sha256sum "$incoming")
[ "@DIGEST@" = "${digest%% *}" ] || { echo 'Incomplete or damaged transfer' >&2; exit 1; }
stage=$(mktemp -d ./.flowloom-logos.XXXXXX)
( umask 022; tar -xf "$incoming" -C "$stage" )
( cd "$stage" && sha256sum -c MANIFEST.sha256 >/dev/null )
if [ -L logos ] || { [ -e logos ] && [ ! -d logos ]; }; then
    echo 'Refusing to touch a symlink or non-directory' >&2
    exit 1
fi
if [ -d logos ]; then
    n=0
    for f in logos/* logos/.[!.]* logos/..?*; do
        [ ! -L "$f" ] || exit 1
        [ -e "$f" ] || continue
        [ -f "$f" ] || exit 1
        n=$((n + 1))
    done
    if [ "$n" -gt 0 ]; then
        [ -f logos/.installed ] && [ ! -s logos/.installed ] || exit 1
        if [ "$n" -eq @TOTAL@ ] &&
                (cd logos && sha256sum -c "../$stage/MANIFEST.sha256" >/dev/null 2>&1); then
            echo 'Same icon pack already installed'
            exit 0
        fi
        # Verify the complete last release plus zero or more additions
        # from a previous run. A count check excludes unrelated files.
        expected=@TOTAL@
        pending=
        # A fresh previous pack has current filenames only. An in-place
        # upgrade also retains every original from before the format change.
        legacy=0
        for old in @OLD_NAMES@; do
            if [ -e "logos/$old" ]; then legacy=1; break; fi
        done
        while read -r hash file; do
            case "$file" in
@PREVIOUS@
                *) printf '%s  %s\n' "$hash" "$file" ;;
            esac
        done < "$stage/MANIFEST.sha256" > "$stage/BASE.sha256"
        if [ "$n" -ne "$expected" ] ||
                ! (cd logos && sha256sum -c "../$stage/BASE.sha256" >/dev/null 2>&1); then
            echo 'Different or incomplete logos directory. Back it up and move it aside first.' >&2
            exit 1
        fi
        if [ -z "$pending" ]; then
            echo 'Same icon pack already installed (previous originals retained)'
            exit 0
        fi
        for file in $pending; do
            adding="$adding $file"
            ln "$stage/$file" "logos/$file"
        done
        (cd logos && sha256sum -c "../$stage/MANIFEST.sha256" >/dev/null)
        adding=
        echo 'Icon pack upgraded (previous originals retained)'
        exit 0
    fi
    empty=1
fi
rm "$stage/MANIFEST.sha256"
: > "$stage/.installed"
chmod 644 "$stage/.installed"
chmod 755 "$stage"
if [ "$empty" = 1 ]; then rmdir logos; fi
mv "$stage" logos
stage=
echo 'Icon pack installed'
"""


def remote_command(archive, count, previous=None, added=()):
    cases = []
    old_names = []
    additions = sorted(added)
    for name in additions:
        if not build_icons.FILENAME.fullmatch(name) or name in (previous or {}):
            raise ValueError(f"invalid new icon for {name}")
    # One case body keeps the installer small even with a long list of additions.
    if additions:
        cases.append(f"""                {'|'.join(additions)})
                    if [ -e "logos/$file" ]; then
                        echo "$hash  $file"
                    else
                        expected=$((expected - 1))
                        pending="$pending $file"
                    fi ;;""")
    for name, old in sorted((previous or {}).items()):
        if (not build_icons.FILENAME.fullmatch(name) or not build_icons.FILENAME.fullmatch(old["file"])
                or old["file"] == name or old["file"].partition(".")[0] != name.partition(".")[0]
                or not re.fullmatch("[0-9a-f]{64}", old["sha256"])):
            raise ValueError(f"invalid previous icon for {name}")
        old_names.append(old["file"])
        cases.append(f"""                {name})
                    if [ "$legacy" = 0 ]; then
                        echo "$hash  $file"
                        continue
                    fi
                    echo '{old["sha256"]}  {old["file"]}'
                    if [ -e "logos/$file" ]; then
                        expected=$((expected + 1))
                        echo "$hash  $file"
                    else
                        pending="$pending $file"
                    fi ;;""")
    return (INSTALL.replace("@DIGEST@", hashlib.sha256(archive).hexdigest())
            .replace("@OLD_NAMES@", " ".join(old_names))
            .replace("@TOTAL@", str(count + 1)).replace("@PREVIOUS@", "\n".join(cases)))


def transfer(command, archive):
    """Send the installer and the archive over stdin in a single SSH session."""
    # Some router SSH servers reject long exec requests before stdin opens.
    # Read exactly the script prefix without buffering any archive bytes.
    # Check it against the digest in the SSH command before invoking the shell.
    script = command.encode("ascii")
    if not script or len(script) > 131072:
        raise ValueError("unexpected installer size")
    bootstrap = r"""set -eu
umask 077
script=$(mktemp /tmp/flowloom-script.XXXXXX)
trap 'rm -f "$script"' EXIT
trap 'exit 1' HUP INT TERM
dd bs=1 count=@SIZE@ >"$script" 2>/dev/null
digest=$(sha256sum "$script")
[ "${digest%% *}" = "@HASH@" ] || exit 1
sh "$script"
"""
    bootstrap = bootstrap.replace("@SIZE@", str(len(script))).replace("@HASH@", hashlib.sha256(script).hexdigest())
    return bootstrap, script + archive


def ssh_command(host, command):
    # Use the system SSH configuration for keys and ports. A server's host
    # key must be trusted already, and no arguments can be added via --host.
    if not re.fullmatch(r"(?:[A-Za-z0-9_][A-Za-z0-9_.-]*@)?[A-Za-z0-9_][A-Za-z0-9_.-]*", host):
        raise ValueError("use an SSH config alias or a plain [user@]hostname")
    return ["ssh", "-T", "-o", "StrictHostKeyChecking=yes", "--", host, command]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True, help="local cache of original artwork")
    parser.add_argument("--download", action="store_true", help="fetch missing originals via HTTPS")
    parser.add_argument("--host", help="trusted OpenSSH destination, e.g. root@router")
    parser.add_argument("--apply", action="store_true", help="explicitly install the pack over SSH")
    args = parser.parse_args()
    if args.apply:
        if not args.host:
            parser.error("--apply requires --host")
        ssh_command(args.host, "")  # validate before contacting any vendor
    manifest = json.loads(build_icons.MANIFEST.read_text(encoding="utf-8"))
    artwork = build_icons.assemble(build_icons.sources(manifest), args.cache, args.download)
    archive = make_archive(artwork)
    print(f"Verified {len(artwork)} originals, {len(archive)} bytes to transfer", flush=True)
    if not args.apply:
        print("Dry run. Add --apply --host user@router to install.")
        return
    previous = {row["file"]: row["previous"] for row in manifest["apps"] if "previous" in row}
    added = [row["file"] for row in manifest["apps"] if row.get("added")]
    command = remote_command(archive, len(artwork), previous, added)
    bootstrap, payload = transfer(command, archive)
    result = subprocess.run(ssh_command(args.host, bootstrap), input=payload)
    if result.returncode:
        raise SystemExit(f"SSH returned {result.returncode}. Check the router before retrying.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, ImportError) as exc:
        raise SystemExit(str(exc))
