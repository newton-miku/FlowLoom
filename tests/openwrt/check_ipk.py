#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Audit the three actual OpenWrt IPKs and run their ARM64 programs with QEMU."""
from email.parser import Parser
from io import BytesIO
import json
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
ARCH = "aarch64_cortex-a53"
PACKAGES = {
    "flowloom-core": {"libc", "libbpf1", "jsonfilter", "usign"},
    "flowloom-policy": {"libc", "flowloom-core", "nftables", "ip-full", "iputils-ping", "jsonfilter", "flock"},
    "luci-app-flowloom": {"libc", "flowloom-core", "luci-base", "rpcd", "jsonfilter"},
}
EXECUTABLES = {
    "usr/sbin/flowloomd", "usr/sbin/flowloom-observer", "usr/sbin/flowloom-wan", "etc/init.d/flowloom",
    "usr/libexec/flowloom/interfaces",
    "usr/libexec/flowloom/rules", "etc/init.d/flowloom-rules",
    "usr/sbin/flowloom-policy", "etc/init.d/flowloom-policy",
    "usr/libexec/flowloom/monitor", "usr/libexec/rpcd/flowloom", "usr/libexec/flowloom/devices",
}
BPF = "usr/lib/flowloom/observe.bpf.o"
FLR = "usr/share/flowloom/services.flr"
CORE_CONFIG = "etc/config/flowloom.settings"
POLICY_CONFIG = "etc/config/flowloom.policy"
FILES = {
    "flowloom-core": {BPF, FLR, CORE_CONFIG, "usr/sbin/flowloomd",
                      "usr/libexec/flowloom/rules", "etc/init.d/flowloom-rules", "usr/share/flowloom/rules.pub",
                      "usr/sbin/flowloom-observer", "usr/sbin/flowloom-wan", "etc/init.d/flowloom", "usr/libexec/flowloom/interfaces"},
    "flowloom-policy": {POLICY_CONFIG, "usr/sbin/flowloom-policy", "usr/share/luci/menu.d/flowloom-policy.json",
                        "etc/init.d/flowloom-policy", "usr/libexec/flowloom/monitor"},
    "luci-app-flowloom": {"usr/libexec/rpcd/flowloom", "usr/libexec/flowloom/devices"},
}
SOURCES = {FLR: ROOT / "engine/build/services.flr"}
for src, dst in (("ui/htdocs", "www/"), ("ui/root", "")):
    folder = ROOT / src
    for file in folder.rglob("*"):
        if file.is_file():
            path = dst + file.relative_to(folder).as_posix()
            FILES["luci-app-flowloom"].add(path)
            SOURCES[path] = file


def files(blob):
    """Read ordinary files only. Directory entries can be shared by packages."""
    result = {}
    with tarfile.open(fileobj=BytesIO(blob), mode="r:gz") as ar:
        for member in ar:
            path = PurePosixPath(member.name)
            assert not path.is_absolute() and ".." not in path.parts, path
            if member.isdir():
                continue
            name = path.as_posix()
            assert member.isfile() and name not in result and name != ".", name
            result[name] = (member.mode, ar.extractfile(member).read())
    return result


def verify(pkg, ipk, root):
    outer = files(ipk.read_bytes())
    assert outer["debian-binary"][1].strip() == b"2.0"
    control = files(outer["control.tar.gz"][1])
    info = Parser().parsestr(control["control"][1].decode())
    assert info["Package"] == pkg and info["Architecture"] == ARCH, info.as_string()
    assert info["Source"] == "package/flowloom", info.as_string()
    if pkg == "flowloom-policy":
        mode, script = control["prerm-pkg"]
        assert mode & 0o111, oct(mode)
        subprocess.run(["sh", ROOT / "tests/openwrt/prerm.sh"], input=script, check=True)
    else:
        assert "prerm-pkg" not in control, pkg
        for filename in ("preinst", "postinst-pkg") if pkg == "flowloom-core" else ("postinst-pkg",):
            mode, script = control[filename]
            assert mode & 0o111, (filename, oct(mode))
            (root / f"{pkg}-{filename}").write_bytes(script)
    assert ipk.name == f"{pkg}_{info['Version']}_{ARCH}.ipk", ipk
    deps = {entry.strip() for entry in info["Depends"].split(",")}
    assert deps == PACKAGES[pkg], (pkg, deps, PACKAGES[pkg])
    configs = set(control.get("conffiles", (0, b""))[1].decode().split())
    assert configs == {"/" + f for f in FILES[pkg] if f.startswith("etc/config/")}, configs
    data = files(outer["data.tar.gz"][1])
    assert set(data) == FILES[pkg], (pkg, set(data) ^ FILES[pkg])
    for name, (mode, blob) in data.items():
        target = root / name
        assert blob and not target.exists(), f"Empty or conflicting file: {name}"
        assert bool(mode & 0o111) == (name in EXECUTABLES), (name, oct(mode))
        if "/" + name in configs:
            assert mode == 0o600, (name, oct(mode))
        if name != BPF and not name.startswith("usr/sbin/"):
            src = SOURCES.get(name, ROOT / "openwrt/root" / name)
            assert blob == src.read_bytes(), name
            if name == CORE_CONFIG:
                assert blob.startswith(b"enabled=0\n") or b"\nenabled=0\n" in blob, blob
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(blob)
        target.chmod(mode)
    print(f"{ipk.name}  {ipk.stat().st_size} bytes  {len(data)} files  {info['Depends']}")
    return info["Version"]


def elf_check(root):
    for name in sorted(EXECUTABLES | {BPF}):
        if not name.startswith("usr/sbin/") and name != BPF:
            continue
        path = root / name
        header = subprocess.check_output(["readelf", "-h", path], text=True)
        assert "ELF64" in header and "little endian" in header, header
        if name != BPF:
            assert "AArch64" in header, header
            continue
        assert "BPF" in header and "REL (" in header, header
        sections = subprocess.check_output(["readelf", "-SW", path], text=True)
        for key in (".BTF ", ".BTF.ext ", ".maps ", "tcx/ingress ", "tcx/egress "):
            assert key in sections, (key, sections)
        assert ".debug_info " not in sections
        assert str(ROOT).encode() not in path.read_bytes(), "local build path in BPF image"


def execute(sdk, root):
    # Use target musl and the libraries produced by the same SDK. No binfmt
    # registration, package installation or network interfaces are needed.
    (toolchain,) = (sdk / "staging_dir").glob("toolchain-aarch64*")
    (target,) = (sdk / "staging_dir").glob("target-aarch64*")
    loader = toolchain / "lib/libc.so"
    libraries = ":".join(str(p) for p in (toolchain / "lib", target / "lib", target / "usr/lib"))

    def run(program, *args, **opts):
        return subprocess.run(["qemu-aarch64", loader, "--library-path", libraries,
                               root / "usr/sbin" / program, *args], check=True,
                              text=True, timeout=30, **opts)

    sys.path.insert(0, str(ROOT / "app/tests"))
    from samples import all_samples, check_reassembly, SAMPLE_FLOWS, SAMPLE_KNOWN
    from catalog_replay import replay_catalog
    state = root / "state"
    run("flowloomd", "--rules", root / FLR, "--input", "-", "--http",
        "--detail-seconds", "60", "--state-dir", state, input="\n".join(all_samples()) + "\n")
    stats = json.loads((state / "status.json").read_bytes())["stats"]
    rows = json.loads((state / "records.json").read_bytes())["rows"]
    assert stats["flows"] == SAMPLE_FLOWS and stats["known"] == SAMPLE_KNOWN, stats
    assert stats["rejected"] == 0, stats
    check_reassembly(rows)
    assert {"GitHub", "飞书", "豆包", "腾讯云 DNSPod", "阿里云公共 DNS"} <= {r["name"] for r in rows}
    replay_catalog(lambda *args, **opts: run("flowloomd", *args, **opts), root / FLR)
    assert json.loads(run("flowloom-wan", "--status", state, capture_output=True).stdout)["running"] is False
    run("flowloom-observer", "--help")
    run("flowloom-policy", "check", root / POLICY_CONFIG)
    print("ARM64/musl: packaged daemon replay, observer startup and policy check passed")


def main():
    if not __debug__ or len(sys.argv) != 3:
        raise SystemExit("usage: python3 check_ipk.py SDK_DIR EMPTY_OUTPUT_DIR (assertions required)")
    sdk, out = (Path(arg).resolve() for arg in sys.argv[1:])
    assert not any(out.iterdir())
    packages = {}
    versions = set()
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for pkg in PACKAGES:
            (ipk,) = (sdk / "bin" / "packages").rglob(f"{pkg}_*.ipk")
            versions.add(verify(pkg, ipk, root))
            packages[pkg] = ipk
        assert len(versions) == 1, versions
        subprocess.run(["sh", ROOT / "tests/openwrt/install.sh", root / "flowloom-core-preinst",
                        root / "flowloom-core-postinst-pkg", root / "luci-app-flowloom-postinst-pkg"],
                       check=True)
        elf_check(root)
        execute(sdk, root)
    for ipk in packages.values():
        shutil.copyfile(ipk, out / ipk.name)


if __name__ == "__main__":
    main()
