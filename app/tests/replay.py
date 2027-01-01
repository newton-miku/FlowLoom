#!/usr/bin/env python3
"""Offline app ABI replay. No sockets, root privileges or network access."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
from samples import all_samples, check_reassembly, health, http_flow, SAMPLE_FLOWS, SAMPLE_KNOWN

ROOT = Path(__file__).resolve().parents[1]
RULES = ROOT.parent / "engine" / "build" / "services.flr"


def check_accounting(status, rows, extra_known=(0, 0)):
    """The small fixtures include every finalized row except extra_known."""
    stats = status["stats"]
    for direction, extra in zip(("up", "down"), extra_known):
        field = direction + "_bytes"
        total = sum(int(row[field]) for row in rows) + extra
        unknown = sum(int(row[field]) for row in rows if not row["id"])
        assert stats["accounted_" + field] == str(total), status
        assert stats["unknown_" + field] == str(unknown), status
        assert sum(int(s[field]) for s in status["services"]) + unknown == total, status
        assert sum(int(s[field]) for s in status["reasons"]) == unknown, status


def check_cumulative(binary, state):
    # Repeated finals and meter updates are cumulative. Both counters of a
    # regressing event must be rejected, even if one of them has advanced.
    first = http_flow("unknown.example", cookie=11, born=12)
    meter = json.loads(first[-1])
    known = http_flow("api.github.com", cookie=13, born=14)
    events = [health(), *first, first[-1], json.dumps(dict(meter, event="final")),
              json.dumps(dict(meter, up_bytes=124, down_bytes=999)),
              json.dumps(dict(meter, up_bytes=400, down_bytes=300)), *known, health()]

    def run(lines, mode):
        subprocess.run([str(binary), "--input", "-", "--state-dir", str(state),
                        "--rules", str(RULES), "--http", "--mode", mode],
                       input="\n".join(lines) + "\n", text=True, check=True)
        result = json.loads((state / "status.json").read_bytes())
        assert result["online"] is False and result["rates"] == [], result
        assert json.loads((state / "records.json").read_bytes())["rows"] == []
        return result["stats"]

    for mode in ("observe", "count"):
        stats = run(events, mode)
        assert stats["rejected"] == 1 and stats["flows"] == 2, stats
        assert (stats["up_bytes"], stats["down_bytes"]) == ("900", "1800"), stats
        assert (stats["accounted_up_bytes"], stats["accounted_down_bytes"]) == ("525", "540"), stats
        expected = ("400", "300") if mode == "observe" else ("525", "540")
        assert (stats["unknown_up_bytes"], stats["unknown_down_bytes"]) == expected, stats
    # No health stream. A second tuple saturates the aggregate rather than
    # wrapping it, and visible counters fall back to the finalized totals.
    limit = (1 << 64) - 1
    huge = dict(meter, event="final", issued=0, up_bytes=limit - 1, down_bytes=limit)
    stats = run([json.dumps(huge), json.dumps(dict(huge, cookie=22))], "count")
    for prefix in ("", "accounted_", "unknown_"):
        assert stats[prefix + "up_bytes"] == stats[prefix + "down_bytes"] == str(limit), stats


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
            "--rules", str(RULES),
            "--detail-seconds", "60", "--http",
        ], cwd=ROOT, text=True, capture_output=True, check=False)
        if result.returncode:
            raise SystemExit(result.stderr or f"flowloomd exited {result.returncode}")
        status = json.loads((state / "status.json").read_text(encoding="utf-8"))
        records = json.loads((state / "records.json").read_text(encoding="utf-8"))
        assert status["stats"]["flows"] == SAMPLE_FLOWS, status
        assert status["stats"]["known"] == SAMPLE_KNOWN, status
        assert status["stats"]["rejected"] == 0, status
        assert status["online"] is False and status["rates"] == [], status
        assert status["device_epoch"] == ""
        assert len(status["devices"]) == 1 and status["devices"][0]["client"] == "device-001", status
        assert not (state / "clients.tsv").exists()
        check_accounting(status, records["rows"])
        names = {row["name"] for row in records["rows"]}
        assert {"GitHub", "飞书", "豆包", "腾讯云 DNSPod", "阿里云公共 DNS"} <= names, records
        assert any(row["reason"] == "duplicate_ordinal" for row in records["rows"]), records
        assert any(row["reason"] == "no_rule" and row["host"] == "subdomain.github.com"
                   for row in records["rows"]), records
        assert any(row["dst"] == "223.5.5.5" and row["name"] == "阿里云公共 DNS"
                   for row in records["rows"]), records
        check_reassembly(records["rows"])
        github = next(row for row in records["rows"] if row["sport"] == 50000)
        assert github["up_bytes"] == "125", records
        assert github["down_bytes"] == "240", records
        check_cumulative(binary, Path(td) / "cumulative")
    print("app replay passed")

if __name__ == "__main__":
    main()
