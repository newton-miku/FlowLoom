#!/usr/bin/env python3
"""Build and compare e31129c with the current engine using identical flags."""
from __future__ import annotations

import argparse
import io
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SOURCES = ("flowloom_engine.c", "flowloom_fl.c", "didx.c", "didx_file.c")


def run(command: list[str], cwd: Path | None = None) -> str:
    return subprocess.check_output(command, cwd=cwd, text=True,
                                   stderr=subprocess.STDOUT)


def compile_engine(source_root: Path, output: Path) -> None:
    include = source_root / "include"
    sources = [source_root / "src" / name for name in SOURCES]
    bench = ROOT / "engine" / "benchmarks" / "bench_engine.c"
    run(["gcc", "-std=c11", "-O2", "-Wall", "-Wextra", "-Wpedantic",
         "-Werror", f"-I{include}", *(str(p) for p in sources), str(bench),
         "-o", str(output)])


def extract_revision(revision: str, destination: Path) -> Path:
    archive = subprocess.check_output(["git", "archive", revision, "engine"],
                                      cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as tar:
        tar.extractall(destination)
    return destination / "engine"


def parse(stdout: str) -> dict[str, int]:
    values: dict[str, int] = {}
    for line in stdout.splitlines():
        fields = line.split(",")
        if len(fields) == 5 and fields[0] in {"fl_host", "http", "tls", "init"}:
            values[fields[0]] = int(fields[4])
    return values


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rules", default=str(ROOT / "engine" / "build" / "services.flr"))
    parser.add_argument("--rounds", type=int, default=1000000)
    parser.add_argument("--repetitions", type=int, default=5)
    args = parser.parse_args()
    rules = Path(args.rules).resolve()
    with tempfile.TemporaryDirectory(prefix="flowloom-bench-") as temp:
        temp_path = Path(temp)
        baseline_root = extract_revision("e31129c", temp_path / "baseline")
        baseline_exe = temp_path / ("baseline.exe" if os.name == "nt" else "baseline")
        candidate_exe = temp_path / ("candidate.exe" if os.name == "nt" else "candidate")
        compile_engine(baseline_root, baseline_exe)
        compile_engine(ROOT / "engine", candidate_exe)
        results: dict[str, list[list[int]]] = {"baseline": [], "candidate": []}
        for _ in range(args.repetitions):
            for name, executable in (("baseline", baseline_exe),
                                     ("candidate", candidate_exe)):
                output = run([str(executable), str(rules), str(args.rounds)])
                results[name].append(list(parse(output).values()))
        labels = ("fl_host", "http", "tls", "init")
        print("engine,workload,median_ns_per_call,runs")
        for name in ("baseline", "candidate"):
            for index, label in enumerate(labels):
                values = [row[index] for row in results[name]]
                print(f"{name},{label},{statistics.median(values)},{','.join(map(str, values))}")
        for label, index in zip(labels, range(len(labels))):
            old = statistics.median(row[index] for row in results["baseline"])
            new = statistics.median(row[index] for row in results["candidate"])
            print(f"speedup,{label},{old / new:.3f}x")


if __name__ == "__main__":
    main()
