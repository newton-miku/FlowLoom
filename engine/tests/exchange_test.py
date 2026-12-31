#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Exercise the public JSON and protobuf CLIs against the portable DIDX writer."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ENGINE = Path(__file__).resolve().parents[1]
TOOLS = ENGINE / "tools"
sys.path.insert(0, str(TOOLS))
from domain_codec import RuleSet, SCHEMA
from index import LOCAL, compile_index


def compile_file(source, dest):
    subprocess.run([sys.executable, "-B", TOOLS / "compile_rules.py", source, dest], check=True)
    pb, = dest.glob("*.pb")
    didx, = dest.glob("*.didx")
    assert pb.stem == didx.stem
    return pb, didx


def roundtrip(source, work):
    pb, image = compile_file(source, work / "json")
    doc = RuleSet.FromString(pb.read_bytes())
    assert doc.id_space == LOCAL
    assert doc.source_sha256 == hashlib.sha256(source.read_bytes()).digest()
    expected, _ = compile_index(LOCAL, [
        (r.host, r.kind, r.evidence, r.port, r.app_id, r.rule_id) for r in doc.rules
    ])
    assert image.read_bytes() == expected, "the two DIDX writers disagree"

    # A clean output directory ensures existing artifacts cannot mask a missing write.
    pb2, image2 = compile_file(pb, work / "protobuf")
    for before, after in [(pb, pb2), (image, image2)]:
        assert before.name == after.name and before.read_bytes() == after.read_bytes()
    return doc


def main():
    if not __debug__:
        raise SystemExit("run with Python assertions enabled")
    assert SCHEMA == (TOOLS / "domain_v1.proto").read_text(encoding="utf-8")
    example = ENGINE / "rules/example.json"
    with tempfile.TemporaryDirectory(prefix="flowloom exchange ") as tmp:
        root = Path(tmp)
        roundtrip(example, root / "example")
        international = root / "idna.json"
        data = json.loads(example.read_bytes())
        data["rules"][0]["domain"] = "BÜCHER.example."
        international.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        doc = roundtrip(international, root / "idna")
        assert doc.rules[0].host == "xn--bcher-kva.example"

        # Readers must reject an unknown required feature without publishing output.
        doc.required_features = 1
        future = root / "future.pb"
        future.write_bytes(doc.SerializeToString(deterministic=True))
        rejected = root / "rejected"
        result = subprocess.run([sys.executable, "-B", TOOLS / "compile_rules.py", future, rejected],
                                capture_output=True)
        assert result.returncode and b"unsupported version or feature" in result.stderr, result
        assert not rejected.exists() or not any(rejected.iterdir())
    print("Exchange JSON/protobuf round trips, schema, IDNA and DIDX compatibility passed")


if __name__ == "__main__":
    main()
