#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Regression check for observer/daemon socket startup ordering."""
from __future__ import annotations

import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
OBSERVER = ROOT / "observer/flowloom-observer"
SOURCE = ROOT / "observer/flowloom_observer.c"


def source_check() -> None:
    text = SOURCE.read_text(encoding="utf-8")
    assert "reconnect_wait" in text
    assert "SOCKET_WAIT_NS" in text
    assert "signal(SIGINT, on_signal);" in text
    assert text.index("signal(SIGINT, on_signal);") < text.index("reconnect_wait(&o")


def binary_check() -> None:
    if not OBSERVER.is_file() or not os.access(OBSERVER, os.X_OK):
        print("observer startup wait source check passed")
        return
    with tempfile.TemporaryDirectory(prefix="fl-observer-start-") as td:
        path = Path(td) / "events.sock"
        args = [str(OBSERVER), "--object", "/dev/null", "--interface", "lo",
                "--socket", str(path)]
        with subprocess.Popen(args) as waiting:
            time.sleep(0.15)
            assert waiting.poll() is None
            waiting.terminate()
            assert waiting.wait(timeout=3) == 0, "stopping before attach reported an error"
        proc = subprocess.Popen(
            args,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            time.sleep(0.15)
            assert proc.poll() is None, "observer exited before daemon socket appeared"
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as receiver:
                receiver.bind(str(path))
                deadline = time.monotonic() + 3
                while proc.poll() is None and time.monotonic() < deadline:
                    time.sleep(0.02)
                assert proc.poll() is not None, "observer did not continue after socket appeared"
                stderr = proc.stderr.read() if proc.stderr else ""
                assert "BPF open failed" in stderr or "TCX initialization failed" in stderr, stderr
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=3)
    print("observer startup wait passed")


if __name__ == "__main__":
    source_check()
    binary_check()
