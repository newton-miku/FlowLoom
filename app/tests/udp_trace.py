# SPDX-License-Identifier: GPL-2.0-only
"""Linux UDP decoder and socket filter tests, with an optional loopback check."""
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile


def main():
    if not sys.platform.startswith("linux"):
        print("Linux UDP diagnostics tests skipped on this platform")
        return
    here = Path(__file__).resolve().parent
    repo = here.parents[1]
    with tempfile.TemporaryDirectory(prefix="flowloom-udp-") as tmp:
        binary = Path(tmp) / "udp-trace-test"
        compiler = shlex.split(os.environ.get("CC") or "cc")
        subprocess.run([
            *compiler, "-std=c11", "-O2", "-Wall", "-Wextra", "-Wpedantic", "-Werror",
            "-I", str(repo / "observer"), "-I", str(repo / "engine/include"),
            str(here / "udp_trace_test.c"), "-o", str(binary),
        ], check=True)
        subprocess.run([str(binary)], check=True, timeout=60)


if __name__ == "__main__":
    main()
