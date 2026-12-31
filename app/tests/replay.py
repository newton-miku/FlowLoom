#!/usr/bin/env python3
"""Offline app ABI replay. No sockets, root privileges or network access."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
from samples import all_samples

ROOT = Path(__file__).resolve().parents[1]

def main():
    binary = (Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "flowloomd").resolve()
    local_tmp = ROOT.parent / ".local"
    local_tmp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=local_tmp) as td:
        state = Path(td) / "state"
        fixture = Path(td) / "samples.ndjson"
        fixture.write_text("\n".join(all_samples()) + "\n", encoding="ascii")
        result = subprocess.run([
            str(binary), "--input", str(fixture), "--state-dir", str(state),
            "--rules", str(ROOT.parent / "engine" / "build" / "services.flr"),
            "--detail-seconds", "60", "--http",
        ], cwd=ROOT, text=True, capture_output=True, check=False)
        if result.returncode:
            raise SystemExit(result.stderr or f"flowloomd exited {result.returncode}")
        status = json.loads((state / "status.json").read_text(encoding="utf-8"))
        records = json.loads((state / "records.json").read_text(encoding="utf-8"))
        assert status["stats"]["flows"] == 9, status
        assert status["stats"]["known"] == 6, status
        names = {row["name"] for row in records["rows"]}
        assert {"GitHub", "飞书", "豆包", "腾讯云 DNSPod", "阿里云公共 DNS"} <= names, records
        assert any(row["reason"] == "duplicate_ordinal" for row in records["rows"]), records
        assert any(row["reason"] == "no_rule" and row["host"] == "subdomain.github.com"
                   for row in records["rows"]), records
        assert any(row["dst"] == "223.5.5.5" and row["name"] == "阿里云公共 DNS"
                   for row in records["rows"]), records
        reordered = next(row for row in records["rows"] if row["sport"] == 50100)
        assert reordered["name"] == "GitHub" and reordered["reason"] == "none", records
        github = next(row for row in records["rows"] if row["name"] == "GitHub")
        assert github["up_bytes"] == "125", records
        assert github["down_bytes"] == "240", records
    print("app replay passed")

if __name__ == "__main__":
    main()
