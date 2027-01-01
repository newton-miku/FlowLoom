#!/usr/bin/env python3
"""Compare engine source from a git commit with the current working tree."""
from __future__ import annotations

import argparse
import io
import os
from pathlib import Path
import statistics
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
BENCHMARK = ROOT / "engine" / "benchmarks" / "bench_engine.c"
SOURCES = ("flowloom_engine.c", "flowloom_fl.c", "didx.c", "didx_file.c")
WORKLOADS = (
    "didx", "fl_host", "endpoint", "http", "tls", "tls_4096",
    "reverse_4096", "repeat_4096", "conflict_4096", "init",
)
FLAGS = ("-std=c11", "-O2", "-Wall", "-Wextra", "-Wpedantic", "-Werror")


def run(command: list[str], cwd: Path = ROOT) -> str:
    try:
        return subprocess.check_output(command, cwd=cwd, text=True,
                                       stderr=subprocess.STDOUT)
    except FileNotFoundError as exc:
        raise RuntimeError(f"command not found: {command[0]}") from exc
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(f"command failed ({exc.returncode}): {' '.join(command)}\n"
                           f"{exc.output.strip()}") from exc


def resolve_commit(revision: str) -> str:
    try:
        resolved = run(["git", "rev-parse", "--verify", f"{revision}^{{commit}}"]).strip()
        kind = run(["git", "cat-file", "-t", resolved]).strip()
    except RuntimeError as exc:
        shallow = run(["git", "rev-parse", "--is-shallow-repository"]).strip()
        if shallow == "true":
            raise RuntimeError(
                f"baseline {revision!r} is unavailable in this shallow clone. "
                "Fetch that commit or use a full clone, then rerun."
            ) from exc
        raise RuntimeError(
            f"baseline {revision!r} is unavailable as a git commit. "
            "The baseline must be source history, not a signed catalogue."
        ) from exc
    if kind != "commit":
        raise RuntimeError(f"baseline {revision!r} resolves to {kind}, not a commit")
    return resolved


def extract_engine(revision: str, destination: Path) -> Path:
    archive = subprocess.check_output(
        ["git", "archive", "--format=tar", revision, "--", "engine"], cwd=ROOT
    )
    destination.mkdir(parents=True, exist_ok=True)
    root = destination.resolve()
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:") as archive_file:
        for member in archive_file.getmembers():
            target = (destination / member.name).resolve()
            if target != root and root not in target.parents:
                raise RuntimeError(f"unsafe archive member: {member.name}")
            archive_file.extract(member, destination)
    return destination / "engine"


def compile_engine(source_root: Path, output: Path) -> None:
    command = ["gcc", *FLAGS, f"-I{source_root / 'include'}"]
    command.extend(str(source_root / "src" / name) for name in SOURCES)
    command.extend((str(BENCHMARK), "-o", str(output)))
    run(command)


def parse(stdout: str) -> tuple[str, dict[str, dict[str, int]]]:
    lines = [line.strip() for line in stdout.splitlines() if line.strip()]
    if len(lines) < 2 or not lines[0].startswith("bytes,"):
        raise RuntimeError("benchmark output is missing the bytes layout row")
    if lines[1] != "workload,rounds,hits,elapsed_ns,ns_per_call":
        raise RuntimeError("benchmark output has an unexpected header")
    cases: dict[str, dict[str, int]] = {}
    for line in lines[2:]:
        fields = line.split(",")
        if len(fields) != 5:
            raise RuntimeError(f"malformed benchmark row: {line}")
        name, rounds, hits, elapsed, ns_call = fields
        if name in cases:
            raise RuntimeError(f"duplicate benchmark workload: {name}")
        try:
            values = {"rounds": int(rounds), "hits": int(hits),
                      "elapsed_ns": int(elapsed), "ns_per_call": int(ns_call)}
        except ValueError as exc:
            raise RuntimeError(f"non-numeric benchmark row: {line}") from exc
        cases[name] = values
    if tuple(cases) != WORKLOADS:
        raise RuntimeError(f"expected workload order {WORKLOADS}, got {tuple(cases)}")
    return lines[0], cases


def measure(executable: Path, rules: Path, rounds: int) -> dict[str, object]:
    try:
        result = subprocess.run([str(executable), str(rules), str(rounds)],
                                check=True, text=True, capture_output=True)
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(f"benchmark failed for {executable.name}\n{exc.stdout}\n{exc.stderr}") from exc
    layout, cases = parse(result.stdout)
    sink = result.stderr.strip()
    if not sink.startswith("sink="):
        raise RuntimeError(f"benchmark is missing sink validation: {sink!r}")
    return {"layout": layout, "sink": sink, "cases": cases}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--baseline", default="e31129c")
    parser.add_argument("--rules", default=str(ROOT / "engine" / "build" / "services.flr"))
    parser.add_argument("--rounds", type=int, default=500000)
    parser.add_argument("--repetitions", type=int, default=10)
    parser.add_argument("--warmups", type=int, default=2)
    args = parser.parse_args()
    if args.rounds <= 0 or args.repetitions <= 0 or args.warmups < 0:
        parser.error("rounds/repetitions must be positive and warmups cannot be negative")
    baseline = resolve_commit(args.baseline)
    candidate = run(["git", "rev-parse", "HEAD"]).strip()
    rules = Path(args.rules).resolve()
    if not rules.is_file():
        raise RuntimeError(f"rule image does not exist: {rules}")

    with tempfile.TemporaryDirectory(prefix="flowloom-bench-") as temporary:
        temporary_path = Path(temporary)
        baseline_root = extract_engine(baseline, temporary_path / "baseline")
        suffix = ".exe" if os.name == "nt" else ""
        binaries = {
            "baseline": temporary_path / f"baseline{suffix}",
            "candidate": temporary_path / f"candidate{suffix}",
        }
        compile_engine(baseline_root, binaries["baseline"])
        compile_engine(ROOT / "engine", binaries["candidate"])
        for _ in range(args.warmups):
            for name in ("baseline", "candidate"):
                measure(binaries[name], rules, args.rounds)

        results: dict[str, list[dict[str, object]]] = {"baseline": [], "candidate": []}
        print(f"baseline_commit,{baseline}")
        print(f"candidate_commit,{candidate}")
        print(f"rules,{rules}")
        print(f"workloads,{','.join(WORKLOADS)}")
        for index in range(args.repetitions):
            order = ("baseline", "candidate") if index % 2 == 0 else ("candidate", "baseline")
            print(f"run,{index + 1},order,{','.join(order)}")
            pair = {name: measure(binaries[name], rules, args.rounds) for name in order}
            for name in order:
                results[name].append(pair[name])
            if pair["baseline"]["layout"] != pair["candidate"]["layout"]:
                raise RuntimeError("baseline and candidate have different memory layouts")
            if pair["baseline"]["sink"] != pair["candidate"]["sink"]:
                raise RuntimeError("baseline and candidate produced different sink values")
            for workload in WORKLOADS:
                old = pair["baseline"]["cases"][workload]
                new = pair["candidate"]["cases"][workload]
                if old["rounds"] != new["rounds"] or old["hits"] != new["hits"]:
                    raise RuntimeError(f"paired validation differs for {workload}")

        print("engine,workload,median_ns_per_call,median_Mop_s,runs")
        medians: dict[str, dict[str, float]] = {"baseline": {}, "candidate": {}}
        for name in ("baseline", "candidate"):
            for workload in WORKLOADS:
                values = [r["cases"][workload]["elapsed_ns"] / r["cases"][workload]["rounds"]
                          for r in results[name]]
                median = statistics.median(values)
                medians[name][workload] = median
                print(f"{name},{workload},{median:.3f},{1000.0 / median:.3f},"
                      f"{','.join(f'{value:.3f}' for value in values)}")
        print("speedup,workload,baseline_over_candidate")
        for workload in WORKLOADS:
            print(f"speedup,{workload},{medians['baseline'][workload] / medians['candidate'][workload]:.3f}x")


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as exc:
        raise SystemExit(f"error: {exc}") from exc
