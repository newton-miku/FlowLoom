#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Synthetic tests for the offline coverage report. Run with Python 3.9+."""
import csv
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import coverage_report as report

PRIVATE = "hidden-sample.invalid"


def row(**updates):
    record = dict(client="2001:db8::ab", dst="2001:db8::cd", sport=57919, port=30001,
                  proto="udp", host="", id=0, name=PRIVATE, reason="no_endpoint_rule",
                  evidence="none", flows=1, up_bytes="10", down_bytes="40", last=78791,
                  gap="udp_other", ifindex=703, protocol="", protocol_confidence="")
    record.update(updates)
    return record


def host(name=PRIVATE, **updates):
    record = row(proto="tcp", evidence="tls_sni", reason="no_rule", host=name, port=443)
    record.update(updates)
    return record


def catalog(version, clauses):
    """Rows contain service ID, host and optional match, evidence and port."""
    services = {}
    for rid, (sid, domain, *options) in enumerate(clauses, 1):
        match, evidence, port = options + ["exact", "tls", 443][len(options):]
        entry = services.setdefault(sid, dict(id=sid, name=PRIVATE, category="Test",
                                              learnable=False, rules=[]))
        entry["rules"].append(dict(id=rid, domain=domain, match=match, port=port,
                                   evidence=evidence))
    return dict(version=version, namespace=4, services=list(services.values()), endpoints=[])


def encoded(rows):
    return "".join(json.dumps(r) + "\n" for r in rows).encode("utf-8")


class CoverageTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.src = self.root / (PRIVATE + ".ndjson")
        self.dest = self.root / (PRIVATE + ".md")

    def run_cli(self, *args):
        return subprocess.run([sys.executable, "-I", "-B", ROOT / "tools" / "coverage_report.py",
                               *args], capture_output=True, timeout=15, cwd=self.root)

    def records(self, rows):
        self.src.write_bytes(encoded(rows))
        return report.read_rows(self.src)

    def save_catalog(self, data):
        path = self.root / f"{PRIVATE}-{data['version']}.json"
        path.write_text(json.dumps(data), "utf-8")
        return path

    def assert_private(self, data):
        for forbidden in (PRIVATE, "2001:", "192.0.2.", "57919", "30001", "30002",
                          "39177", "78791", "703", "quic", "Traceback", str(self.root)):
            self.assertNotIn(forbidden, data)

    def test_coverage_grouping_and_privacy(self):
        self.records([
            row(id=39177, protocol="dns", evidence="endpoint", up_bytes="99", down_bytes="501"),
            host(down_bytes="90"), host(evidence="http_host", port=80),
            row(client="2001:0db8::ab"), row(port=30002), row(),
            row(client="192.0.2.30", dst="192.0.2.32", down_bytes="90", protocol="quic",
                protocol_confidence="port_hint"),
        ])
        result = self.run_cli("--input", self.src, "--output", self.dest)
        self.assertEqual((0, b"", b""), (result.returncode, result.stdout, result.stderr))
        doc = self.dest.read_text("utf-8")
        self.assertIn("| 已识别 | 1 | 14.286% | 600 | 60.000% |", doc)
        self.assertIn("| 可重放主机证据 | 2 | 33.333% | 150 | 37.500% |", doc)
        self.assertIn("| 理论最大已识别 | 3 | 42.857% | 750 | 75.000% |", doc)
        self.assertIn("| 理论最大新增 | 2 | 28.571% | 150 | 15.000% |", doc)
        self.assertIn("| 未知 IPv6 UDP | 3 | 50.000% | 150 | 37.500% |", doc)
        self.assertIn("| 1 | IPv6 | 3 | 2 | 30 | 120 | 150 | 37.500% | 60.000% |", doc)
        self.assertIn("| 2 | IPv4 | 1 | 1 | 10 | 90 | 100 | 25.000% | 40.000% |", doc)
        self.assertIn("多目标端口组 1 组，共 150 B，占未知 UDP 字节 60.000%", doc)
        self.assertIn("准确率", doc)
        self.assert_private(doc)

    def test_separation_and_display_limit(self):
        rows = self.records([row(), row(sport=57918), row(ifindex=702),
                             row(client="2001:db8::ac"), row(dst="2001:db8::ce"),
                             row(port=30002, up_bytes=123)])
        doc = report.summarize(rows, top=1)
        self.assertIn("共 5 组", doc)
        self.assertEqual(1, doc.count("| IPv6 |"))
        self.assertIn("| 1 | IPv6 | 2 | 2 | 133 | 80 | 213 |", doc)
        self.assertIn("前 5 组占 100.000%", doc)

    def test_zero_and_large_counters(self):
        doc = report.summarize(self.records([row(id=1, up_bytes=0, down_bytes=0)]))
        self.assertIn("| 已识别 | 1 | 100.000% | 0 | — |", doc)
        self.assertIn("共 0 组", doc)
        large = str((1 << 64) - 1)
        self.assertIn(f"{2 * int(large):,}", report.summarize(self.records([
            row(up_bytes=large, down_bytes=large)])))

    def test_evidence_eligibility(self):
        rows = self.records([
            host("API.TEST.invalid."), host(evidence="tls"), host(evidence="http"),
            host(reason="rule_conflict"), host(reason="none", id=5),
            host("", protocol="tls"), host("bad.invalid.."), host("bad.invalid "),
            host("192.0.2.2"), host("invalid"), host("a.b"), host("a.22"), host(port=0),
            host(evidence="endpoint"), host(reason="ech_outer_only"), host(reason="malformed"),
            host(reason="no_evidence"), host(proto="udp"), host(evidence="none", protocol="dns"),
        ])
        keys = [r["_key"] for r in rows]
        self.assertEqual(("api.test.invalid", 443, "tls"), keys[0])
        self.assertEqual(5, sum(key is not None for key in keys))
        self.assertTrue(all(key is None for key in keys[5:]))
        self.assertIn("| 理论最大新增 | 4 |", report.summarize(rows))

    def test_formats_single_and_multiple_interfaces(self):
        for scoped in (True, False):
            record = row(name='合成,"测试"')
            if not scoped:
                del record["ifindex"]
            buf = io.StringIO(newline="")
            buf.write(",".join(record) + "\r\n")
            csv.writer(buf, quoting=csv.QUOTE_ALL).writerow(record.values())
            expected = report.summarize(self.records([record]))
            for ext, data in (("csv", buf.getvalue().encode("utf-8-sig")),
                              ("ndjson", encoded([record])), ("jsonl", encoded([record])),
                              ("json", json.dumps([record]).encode()),
                              ("json", json.dumps({"rows": [record], "evicted": 3}).encode())):
                path = self.src.with_suffix("." + ext)
                path.write_bytes(data)
                self.assertEqual(expected, report.summarize(report.read_rows(path)))
            if not scoped:
                self.assertIn("按单接口统计", expected)

    def test_didx_exact_parent_conflict_and_transport(self):
        rules = catalog(1, [(1, "parent.invalid", "subdomains"),
                            (2, "b.parent.invalid", "subdomains"),
                            (3, "x.b.parent.invalid"), (4, "api.parent.invalid", "exact", "http", 80),
                            (5, "c.parent.invalid"), (6, "c.parent.invalid"),
                            (5, "d.parent.invalid", "subdomains"),
                            (6, "d.parent.invalid", "subdomains")])
        lib = report.load_catalog(self.save_catalog(rules))
        cases = [
            ("parent.invalid", 443, "tls", 0), ("notparent.invalid", 443, "tls", 0),
            ("b.parent.invalid", 443, "tls", 1), ("x.b.parent.invalid", 443, "tls", 3),
            ("y.x.b.parent.invalid", 443, "tls", 2), ("api.parent.invalid", 80, "http", 4),
            ("api.parent.invalid", 443, "tls", 1), ("api.parent.invalid", 443, "http", 0),
            ("api.parent.invalid", 80, "tls", 0), ("x.b.parent.invalid", 8443, "tls", 0),
            ("c.parent.invalid", 443, "tls", 0), ("x.d.parent.invalid", 443, "tls", 0),
        ]
        for domain, port, evidence, expected in cases:
            self.assertEqual(expected, lib.lookup((domain, port, evidence)), domain)

    def test_same_window_disjoint_buckets(self):
        base = self.save_catalog(catalog(1, [(1, "lost.invalid"), (2, "changed.invalid"),
                                              (2, "stable.invalid")]))
        cand = self.save_catalog(catalog(2, [(1, "new.invalid"), (1, "changed.invalid"),
                                              (2, "stable.invalid")]))
        self.records([host("new.invalid"), host("lost.invalid", id=1, reason="none"),
                      host("changed.invalid", id=2, reason="none"), host("stable.invalid"),
                      host(), row(id=39177), host("new.invalid", reason="ech_outer_only"),
                      host("lost.invalid", evidence="none", id=39177)])
        run = self.run_cli(self.src, "--baseline", base, "--candidate", cand)
        self.assertEqual((0, b""), (run.returncode, run.stderr))
        doc = run.stdout.decode()
        self.assertIn("只重放 5 条主机证据，共 250 B", doc)
        self.assertIn("| 候选相对基线 | 0 | 0 |", doc)
        self.assertIn("基线与观察归属不符 1 条，共 50 B", doc)
        for label in ("候选新增命中", "候选丢失命中", "候选改判", "同一服务命中", "两版均未命中"):
            self.assertIn(f"| {label} | 1 | 20.000% | 50 | 20.000% |", doc)
        for label in ("基线", "候选"):
            self.assertIn(f"| {label}重放后已识别 | 5 | 62.500% | 250 | 62.500% |", doc)
        self.assert_private(doc)
        self.assertNotIn("invalid", doc)

    def test_net_change_can_be_negative(self):
        base = self.save_catalog(catalog(1, [(1, "lost.invalid"), (2, "stable.invalid")]))
        cand = self.save_catalog(catalog(2, [(2, "stable.invalid")]))
        self.records([host("lost.invalid", id=1, reason="none", up_bytes=1000, down_bytes=4000),
                      host("stable.invalid", id=2, reason="none", up_bytes=0, down_bytes=100)])
        run = self.run_cli(self.src, "--baseline", base, "--candidate", cand)
        self.assertEqual((0, b""), (run.returncode, run.stderr))
        self.assertIn("| 候选相对基线 | -1 | -5,000 |", run.stdout.decode())

    def test_net_change_can_be_positive(self):
        base = self.save_catalog(catalog(1, [(1, "stable.invalid")]))
        cand = self.save_catalog(catalog(2, [(1, "stable.invalid"), (2, "new.invalid")]))
        # Even if the live engine already knew this service, the baseline did not.
        self.records([host("stable.invalid", id=1, reason="none", up_bytes=0, down_bytes=100),
                      host("new.invalid", id=2, reason="none", up_bytes=200, down_bytes=300)])
        run = self.run_cli(self.src, "--baseline", base, "--candidate", cand)
        self.assertEqual((0, b""), (run.returncode, run.stderr))
        doc = run.stdout.decode()
        self.assertIn("| 理论最大新增 | 0 |", doc)
        self.assertIn("| 候选新增命中 | 1 |", doc)
        self.assertIn("| 候选相对基线 | +1 | +500 |", doc)

    def test_net_change_counts_and_bytes_can_diverge(self):
        base = self.save_catalog(catalog(1, [(1, "lost.invalid"), (2, "changed.invalid")]))
        cand = self.save_catalog(catalog(2, [(2, "new.invalid"), (1, "changed.invalid")]))
        self.records([host("lost.invalid", up_bytes=0, down_bytes=5000),
                      host("new.invalid", up_bytes=0, down_bytes=500),
                      host("changed.invalid", up_bytes=0, down_bytes=4500),
                      row(id=1, up_bytes=12345)])
        run = self.run_cli(self.src, "--baseline", base, "--candidate", cand)
        self.assertEqual((0, b""), (run.returncode, run.stderr))
        doc = run.stdout.decode()
        self.assertIn("| 候选相对基线 | 0 | -4,500 |", doc)
        self.assertIn("| 候选改判 | 1 | 33.333% | 4,500 | 45.000% |", doc)
        self.assert_private(doc)

    def test_project_catalog_validation(self):
        for data in (catalog(1, [(1, "x.invalid"), (1, "X.invalid")]),
                     catalog(1, [(1, "x.invalid", "exact", "tls", 0)]),
                     catalog(1, [(1, "*.invalid")]),
                     dict(version=2, base=1, hosts=[]),
                     dict(catalog(1, [(1, PRIVATE)]), endpoints=[
                         dict(id=1, address="192.0.2.1", protocol="tcp", port=853, service=1)])):
            with self.assertRaises(ValueError):
                report.load_catalog(self.save_catalog(data))

    def test_malformed_rows_and_repeated_sequence(self):
        for changes in (dict(client="bad"), dict(dst="192.0.2.10"), dict(ifindex=0),
                        dict(proto="icmp"), dict(id=True), dict(port=65536), dict(flows=2),
                        dict(sport=-1), dict(up_bytes="2.3"), dict(down_bytes=2**64),
                        dict(evidence=None), dict(host=[]), dict(ifindex=""), dict(seq=0)):
            with self.assertRaises(ValueError):
                self.records([row(**changes)])
        single = row()
        del single["ifindex"]
        for records in ([row(), single], [row(seq="3"), row(seq=3)], [row(), row(seq=1)]):
            with self.assertRaises(ValueError):
                self.records(records)
        self.assertEqual(2, len(self.records([row(), row()])))
        self.assertEqual(2, len(self.records([row(seq="2"), row(seq="1")])))

    def test_export_size_limits(self):
        with self.src.open("wb") as stream:
            stream.truncate(report.MAX_EXPORT_BYTES + 1)
        with self.assertRaises(ValueError):
            report.read_rows(self.src)
        self.src.write_bytes(encoded([row()]) * report.MAX_ROWS)
        self.assertEqual(16384, len(report.read_rows(self.src)))
        with self.src.open("ab") as stream:
            stream.write(encoded([row()]))
        with self.assertRaises(ValueError):
            report.read_rows(self.src)

    def test_anonymous_failure_and_help(self):
        for suffix, raw in ((".ndjson", b""), (".ndjson", encoded([row()]) + PRIVATE.encode()),
                            (".ndjson", b'{"id":1,"id":2}'), (".ndjson", b'\xff'),
                            (".csv", b"a,a\r\n1,2\r\n"), (".csv", b"a,b\r\n1\r\n")):
            path = self.src.with_suffix(suffix)
            path.write_bytes(raw)
            result = self.run_cli(path, "--output", self.dest)
            self.assertEqual((2, b""), (result.returncode, result.stdout))
            self.assertFalse(self.dest.exists())
            self.assert_private(result.stderr.decode())
        self.records([row()])
        for args in (("--baseline", self.src), ("--top", "0"), ("--top", "51"),
                     ("--top", PRIVATE), ("--input", self.src), ("--" + PRIVATE,)):
            result = self.run_cli(self.src, *args)
            self.assertEqual((2, b""), (result.returncode, result.stdout))
            self.assert_private(result.stderr.decode())
        self.assertIn("--candidate", self.run_cli("--help").stdout.decode())

    def test_explicit_local_paths_and_no_clobber(self):
        self.records([row()])
        self.dest.write_text("untouched", "utf-8")
        self.assertEqual(2, self.run_cli(self.src, "--output", self.dest).returncode)
        self.assertEqual(self.dest.read_text("utf-8"), "untouched")
        for path in ("https://test.invalid/log.ndjson", "//test.invalid/log.ndjson",
                     r"\\test.invalid\log.ndjson", r"\\?\C:\data.json"):
            with self.assertRaises(ValueError):
                report.safe_path(path)

    def test_private_hosts_filter_and_aggregate(self):
        self.records([
            host("api.example.invalid", down_bytes=90),
            host("API.EXAMPLE.INVALID.", client="2001:db8::ac", ifindex=702),
            host("192.0.2.8"), host("192.0.2.8."), host("2001:db8::ae"),
            host("bad.invalid.."), host("内部.example"), host("user@hidden.invalid"),
            host("ech.example.invalid", reason="ech_outer_only"),
            host("bad.invalid", reason="malformed"), host("missing.invalid", evidence="none"),
            host("endpoint.invalid", evidence="endpoint"), host("udp.invalid", proto="udp"),
            host("known.example.invalid", id=39177, reason="none"),
            host("test.invalid|md"), host("test.invalid\nnew"), host("test.invalid<abc>"),
        ])
        result = self.run_cli(self.src, "--private-hosts", "--output", self.dest)
        self.assertEqual((0, b"", b""), (result.returncode, result.stdout, result.stderr))
        doc = self.dest.read_text("utf-8")
        self.assertIn("私有报告", doc)
        self.assertIn("请勿直接分享", doc)
        self.assertIn("| 1 | `api.example.invalid` | 443 | tls | 2 | 12.500% | 150 | 17.647% |", doc)
        self.assertEqual(doc.count("invalid"), 1)
        self.assertNotIn("内部.example", doc)
        self.assert_private(doc)
        if os.name == "posix":
            self.assertFalse(self.dest.stat().st_mode & 0o077)

    def test_private_hosts_port_evidence_and_limit(self):
        self.records([host("b.test.invalid", down_bytes=80), host("a.test.invalid", down_bytes=80),
                      host("a.test.invalid", port=853, down_bytes=10),
                      host("a.test.invalid", evidence="http_host", down_bytes=60),
                      host("small.invalid", down_bytes=5), row()])
        result = self.run_cli(self.src, "--private-hosts", "--output", self.dest, "--top", "4")
        self.assertEqual((0, b"", b""), (result.returncode, result.stdout, result.stderr))
        doc = self.dest.read_text("utf-8")
        self.assertIn("| 1 | `a.test.invalid` | 443 | tls | 1 |", doc)
        self.assertIn("| 2 | `b.test.invalid` | 443 | tls | 1 |", doc)
        self.assertIn("| 3 | `a.test.invalid` | 443 | http | 1 |", doc)
        self.assertIn("| 4 | `a.test.invalid` | 853 | tls | 1 |", doc)
        self.assertNotIn("small.invalid", doc)
        self.assert_private(doc)

    def test_private_hosts_require_new_local_file(self):
        self.records([host()])
        self.dest.write_text("untouched", "utf-8")
        for action in ((), ("--output", self.dest), ("--output", "bad.csv"),
                       ("--output", "file:malformed.md"), ("--output", "file.txt:data.md"),
                       ("--output", "https://test.invalid/report.md"),
                       ("--output", r"\\test.invalid\report.md"), ("--output", "//host/share.md"),
                       ("--output", r"\\?\C:\report.md")):
            rejected = self.run_cli(self.src, "--private-hosts", *action)
            self.assertEqual((2, b""), (rejected.returncode, rejected.stdout))
            self.assert_private(rejected.stderr.decode())
        self.assertEqual(self.dest.read_text("utf-8"), "untouched")
        self.assertEqual(set(self.root.iterdir()), {self.src, self.dest})
        self.assert_private(self.run_cli(self.src).stdout.decode())


if __name__ == "__main__":
    unittest.main()
