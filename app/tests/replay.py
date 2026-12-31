#!/usr/bin/env python3
"""Offline app ABI replay. No sockets, root privileges or network access."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "replay.ndjson"

def main():
    binary = (Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "flowloomd").resolve()
    local_tmp = ROOT.parent / ".local"
    local_tmp.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=local_tmp) as td:
        state = Path(td) / "state"
        result = subprocess.run([
            str(binary), "--input", str(FIXTURE), "--state-dir", str(state),
            "--rules", str(ROOT.parent / "engine" / "build" / "services.flr"),
            "--detail-seconds", "60", "--http",
        ], cwd=ROOT, text=True, capture_output=True, check=False)
        if result.returncode:
            raise SystemExit(result.stderr or f"flowloomd exited {result.returncode}")
        status = json.loads((state / "status.json").read_text(encoding="utf-8"))
        records = json.loads((state / "records.json").read_text(encoding="utf-8"))
        assert status["stats"]["flows"] == 1, status
        assert status["stats"]["known"] == 1, status
        assert records["rows"] and records["rows"][0]["name"] == "GitHub", records
        assert records["rows"][0]["up_bytes"] == "125", records
        assert records["rows"][0]["down_bytes"] == "240", records
    print("app replay passed")

if __name__ == "__main__":
    main()
