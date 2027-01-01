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
cleanup() {
    set +e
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
        if [ "$n" -eq @TOTAL@ ] && [ -f logos/.installed ] && [ ! -s logos/.installed ] &&
                (cd logos && sha256sum -c "../$stage/MANIFEST.sha256" >/dev/null 2>&1); then
            echo 'Same icon pack already installed'
            exit 0
        fi
        echo 'Different or incomplete logos directory. Back it up and move it aside first.' >&2
        exit 1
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


def remote_command(archive, count):
    return INSTALL.replace("@DIGEST@", hashlib.sha256(archive).hexdigest()).replace("@TOTAL@", str(count + 1))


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
    command = remote_command(archive, len(artwork))
    result = subprocess.run(ssh_command(args.host, command), input=archive)
    if result.returncode:
        raise SystemExit(f"SSH returned {result.returncode}. Check the router before retrying.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, ImportError) as exc:
        raise SystemExit(str(exc))
