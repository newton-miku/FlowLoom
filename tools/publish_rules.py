#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Stage an authenticated, content-addressed FLR release. Never uploads files."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "openwrt/root/usr/share/flowloom/rules.pub"
BUILTIN = ROOT / "engine/build/services.flr"
OUTPUT = ROOT / "rulesets/catalog-19"
MAX_BYTES = 1 << 20
MAX_VERSION = 2147483647
BUNDLE = "flowloom.flb"
SIGNATURE = re.compile(rb"untrusted comment: [ -~]*\n[A-Za-z0-9+/]{99}=\n")
FORMAT = re.compile(rb"FLOWLOOM-FLR1 ([1-9][0-9]{0,9}) ([1-9][0-9]{1,6}) "
                    rb"([1-9][0-9]{0,3}) ([1-9][0-9]{0,6}) ([0-9a-f]{64})\n")


def require(test, message):
    if not test:
        raise ValueError(message)


def read(path, limit):
    require(path.is_file() and not path.is_symlink(), f"Expected ordinary file {path}")
    with path.open("rb") as f:
        data = f.read(limit + 1)
    require(0 < len(data) <= limit, f"File size outside bounds for {path}")
    return data


def metadata(binary, image, builtin=None):
    args = [binary, "--check-rules", image]
    if builtin:
        args += ["--compatible-with", builtin]
    info = json.loads(subprocess.check_output(args, timeout=30))
    require(info["valid"] is True, "Invalid catalogue")
    for name, limit in (("version", MAX_VERSION), ("services", 4096),
                        ("count", 1000000), ("bytes", MAX_BYTES)):
        require(type(info[name]) is int and 0 < info[name] <= limit, f"Invalid {name}")
    return info


def manifest(binary, image, builtin):
    data = read(image, MAX_BYTES)
    info = metadata(binary, image, builtin)
    require(info["bytes"] == len(data), "Unexpected length")
    digest = hashlib.sha256(data).hexdigest()
    return ("FLOWLOOM-FLR1 {version} {bytes} {services} {count} ".format(**info) +
            digest + "\n").encode("ascii")


def verify_signature(args, folder):
    raw = read(folder / "manifest", 256)
    read(folder / "manifest.sig", 512)
    subprocess.run([args.usign, "-V", "-q", "-p", args.public,
                    "-m", folder / "manifest", "-x", folder / "manifest.sig"],
                   check=True, timeout=30)
    parsed = FORMAT.fullmatch(raw)
    require(parsed, "Invalid stable manifest format")
    return raw, int(parsed[1]), parsed[5].decode("ascii")


def verified_files(args, folder):
    signed, version, digest = verify_signature(args, folder)
    signature = read(folder / "manifest.sig", 512)
    require(SIGNATURE.fullmatch(signature), "Expected a two-line LF-terminated usign signature")
    require(version > metadata(args.daemon, args.builtin)["version"],
            "Release version must exceed the built-in version")
    image = folder / (digest + ".flr")
    require(manifest(args.daemon, image, args.builtin) == signed,
            "Manifest does not match the compatible image")
    # The first three LF-terminated lines are the original signed files.
    # The remaining bytes are exactly the FLR, including any embedded LF.
    data = read(image, MAX_BYTES)
    require(hashlib.sha256(data).hexdigest() == digest, "Image changed during verification")
    return signed, signed + signature + data


def verify(args, folder):
    signed, bundle = verified_files(args, folder)
    require(read(folder / BUNDLE, MAX_BYTES + 256 + 512) == bundle,
            "Upload bundle does not match the signed release")
    return signed


def write(path, data):
    with path.open("xb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def publish(args):
    out = args.output
    require(not out.is_symlink(), "Invalid output directory")
    read(args.public, 512)
    if args.verify or args.bundle_only:
        require(args.secret is None and args.image is None, "Verification never uses a secret or input")
        if args.bundle_only:
            _, data = verified_files(args, out)
            with tempfile.TemporaryDirectory(dir=out) as temporary:
                bundle = Path(temporary) / BUNDLE
                write(bundle, data)
                bundle.replace(out / BUNDLE)
        return verify(args, out)
    require(args.secret is not None and args.image is not None, "Provide --secret and IMAGE.flr")
    secret = args.secret.resolve(strict=True)
    require(not secret.is_relative_to(ROOT) and not secret.is_relative_to(out.resolve()),
            "Store the private key outside the repository and output directory")
    require(secret.is_file() and not args.secret.is_symlink(), "Expected an external private key file")
    data = read(args.image, MAX_BYTES)
    digest = hashlib.sha256(data).hexdigest()
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as temporary:
        stage = Path(temporary)
        image = stage / (digest + ".flr")
        write(image, data)
        signed = manifest(args.daemon, image, args.builtin)
        parsed = FORMAT.fullmatch(signed)
        require(parsed and int(parsed[1]) > metadata(args.daemon, args.builtin)["version"],
                "Release version must exceed the built-in version")
        if any((out / x).exists() for x in ("manifest", "manifest.sig")):
            previous, version, old = verify_signature(args, out)
            require(hashlib.sha256(read(out / (old + ".flr"), MAX_BYTES)).hexdigest() == old,
                    "Previous artifact is missing or changed")
            if previous == signed:
                return verify(args, out)
            require(int(parsed[1]) > version, "Version must increase. Never reuse a published version")
        write(stage / "manifest", signed)
        subprocess.run([args.usign, "-S", "-s", secret, "-m", stage / "manifest",
                        "-x", stage / "manifest.sig", "-c", "FlowLoom stable rules"],
                       check=True, timeout=30)
        _, bundle = verified_files(args, stage)
        write(stage / BUNDLE, bundle)
        verify(args, stage)
        target = out / image.name
        if target.exists():
            require(read(target, MAX_BYTES) == data, "Existing content-addressed image was modified")
        else:
            image.replace(target)
        for name in (BUNDLE, "manifest.sig", "manifest"):
            (stage / name).replace(out / name)
    return verify(args, out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", nargs="?", type=Path)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--verify", action="store_true", help="check all release files, including the upload bundle")
    modes.add_argument("--bundle-only", action="store_true",
                       help="repack an existing verified release for offline upload without signing it again")
    parser.add_argument("--daemon", type=Path, default=ROOT / "app/flowloomd")
    parser.add_argument("--builtin", type=Path, default=BUILTIN)
    parser.add_argument("--secret", type=Path)
    parser.add_argument("--public", type=Path, default=PUBLIC)
    parser.add_argument("--usign", default="usign")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    try:
        print(publish(args).decode("ascii"), end="")
    except (OSError, KeyError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Rule publication failed: {error}\n")


if __name__ == "__main__":
    main()
