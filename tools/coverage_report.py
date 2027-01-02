#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Generate an offline report from a FlowLoom LuCI export.

The command is deliberately offline. It accepts the CSV, NDJSON and JSON
shapes emitted by LuCI and can optionally replay the same rows against two
complete local service catalogues. Host names require an explicit opt-in
and a new private output file.
"""
from __future__ import annotations

import argparse
import csv
import io
import ipaddress
import json
import os
import stat
import sys
from dataclasses import dataclass, field
from pathlib import Path, PureWindowsPath
from typing import Iterable, Iterator, Mapping, Optional

# Use the same domain grammar and full-archive validation as the build.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine" / "tools"))
import rulec

MAX_EXPORT_BYTES = 16 << 20
MAX_ROWS = 16384
MAX_TOP = 50
DEFAULT_TOP = 15
U64 = (1 << 64) - 1
HOST_EVIDENCE = {"tls_sni": "tls", "tls": "tls", "http_host": "http", "http": "http"}
REPLAY_REASONS = frozenset(("none", "no_rule", "rule_conflict"))
REQUIRED_FIELDS = frozenset((
    "client", "dst", "sport", "port", "proto", "host", "id", "name", "reason",
    "evidence", "flows", "up_bytes", "down_bytes", "last", "gap", "protocol",
    "protocol_confidence",
))
OPTIONAL_FIELDS = frozenset(("ifindex", "seq"))


def require(condition: bool) -> None:
    if not condition:
        raise ValueError("invalid input")


def safe_path(value: str) -> Path:
    # Check the original string before pathlib collapses repeated separators.
    require(value and "://" not in value and not value.replace("\\", "/").startswith("//"))
    # Reject alternate data streams and URI forms without "//".
    require(":" not in value[len(PureWindowsPath(value).drive):])
    return Path(value)


def output_path(value: str) -> Path:
    path = safe_path(value)
    require(path.suffix.lower() == ".md")
    if os.name == "nt":
        import ctypes
        # A local-looking drive letter or junction can point to a network.
        directory = path.parent.resolve(strict=True)
        require(not directory.drive.startswith("\\\\"))
        require(ctypes.windll.kernel32.GetDriveTypeW(directory.anchor) in (2, 3, 6))
    return path


def read_local(path: Path, limit: int = MAX_EXPORT_BYTES) -> bytes:
    info = path.stat()
    require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= limit)
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    require(0 < len(data) <= limit)
    return data


def unsigned(value, maximum: int = U64) -> int:
    if isinstance(value, str):
        require(0 < len(value) <= 20 and value.isascii() and value.isdecimal())
        value = int(value)
    require(type(value) is int and 0 <= value <= maximum)
    return value


def address(value):
    require(isinstance(value, str) and 0 < len(value) <= 45 and "%" not in value)
    return ipaddress.ip_address(value)


def iter_input(path: Path) -> Iterator[dict]:
    suffix = path.suffix.lower()
    require(suffix in (".csv", ".ndjson", ".jsonl", ".json"))
    text = read_local(path).decode("utf-8-sig")
    if suffix == ".csv":
        stream = csv.reader(io.StringIO(text, newline=""), strict=True)
        fields = next(stream, [])
        require(fields and all(fields) and len(fields) == len(set(fields)))
        for values in stream:
            require(len(values) == len(fields))
            yield dict(zip(fields, values))
    elif suffix == ".json":
        obj = json.loads(text, object_pairs_hook=rulec.unique_pairs)
        if isinstance(obj, dict):
            require(set(obj) in ({"rows"}, {"rows", "evicted"}))
            obj = obj["rows"]
        require(isinstance(obj, list))
        yield from obj
    else:
        for line in io.StringIO(text):
            if line.strip():
                yield json.loads(line, object_pairs_hook=rulec.unique_pairs)


def read_rows(path: Path) -> list[dict]:
    rows = []
    sequences = set()
    scoped = numbered = None
    for row in iter_input(path):
        require(isinstance(row, dict) and len(rows) < MAX_ROWS)
        keys = set(row)
        require(REQUIRED_FIELDS <= keys <= REQUIRED_FIELDS | OPTIONAL_FIELDS)
        require(row["proto"] in ("tcp", "udp") and unsigned(row["flows"]) == 1)
        src, dst = address(row["client"]), address(row["dst"])
        require(src.version == dst.version)
        require(isinstance(row["host"], str) and len(row["host"]) <= 254)
        for field_name in ("name", "reason", "evidence", "gap", "protocol",
                           "protocol_confidence"):
            require(isinstance(row[field_name], str) and len(row[field_name]) <= 64)
        unsigned(row["last"])
        if scoped is None:
            scoped, numbered = "ifindex" in row, "seq" in row
        require(scoped == ("ifindex" in row) and numbered == ("seq" in row))
        ifindex = unsigned(row["ifindex"], 0xFFFFFFFF) if scoped else None
        require(ifindex != 0)
        if numbered:
            seq = unsigned(row["seq"])
            require(seq and seq not in sequences)
            sequences.add(seq)
        row.update(_src=src, _dst=dst, _sport=unsigned(row["sport"], 65535),
                   _port=unsigned(row["port"], 65535), _id=unsigned(row["id"], 0xFFFFFFFF),
                   _up=unsigned(row["up_bytes"]), _down=unsigned(row["down_bytes"]),
                   _ifindex=ifindex)
        row["_key"] = replay_key(row)
        rows.append(row)
    require(rows)
    return rows


@dataclass
class Totals:
    count: int = 0
    up: int = 0
    down: int = 0

    @property
    def size(self) -> int:
        return self.up + self.down

    def add(self, row: Mapping) -> None:
        self.count += 1
        self.up += row["_up"]
        self.down += row["_down"]


@dataclass
class UdpGroup(Totals):
    ports: set[int] = field(default_factory=set)
    family: int = 4

    def add(self, row: Mapping) -> None:
        super().add(row)
        self.ports.add(row["_port"])


def totals(rows: Iterable[Mapping]) -> Totals:
    result = Totals()
    for row in rows:
        result.add(row)
    return result


def share(value: int, denominator: int) -> str:
    return f"{value / denominator:.3%}" if denominator else "—"


def signed_value(value: int) -> str:
    return f"{value:+,}" if value else "0"


def metric(label: str, value: Totals, base: Totals) -> str:
    return (f"| {label} | {value.count:,} | {share(value.count, base.count)} | "
            f"{value.size:,} | {share(value.size, base.size)} |")


def replay_key(row: Mapping) -> Optional[tuple[str, int, str]]:
    if row["proto"] != "tcp" or row["reason"] not in REPLAY_REASONS or not row["_port"]:
        return None
    evidence = HOST_EVIDENCE.get(row["evidence"])
    if evidence:
        try:
            return rulec.canonical_name(row["host"]), row["_port"], evidence
        except ValueError:
            pass
    return None


@dataclass(frozen=True)
class Catalog:
    version: int
    services: int
    rules: int
    exact: dict
    children: dict
    names: dict

    def lookup(self, key: tuple[str, int, str]) -> int:
        # rulec requires nonzero ports and a single evidence per clause. Equal
        # keys therefore tie. A conflict (0) stops fallback just like a hit.
        if key in self.exact:
            return self.exact[key]
        host, port, evidence = key
        parent = host.partition(".")[2]
        while "." in parent:
            key = (parent, port, evidence)
            if key in self.children:
                return self.children[key]
            parent = parent.partition(".")[2]
        return 0


def load_catalog(path: Path) -> Catalog:
    obj = rulec.decode(read_local(path, rulec.MAX_INPUT))
    rulec.build(obj)
    exact, children = {}, {}
    count = len(obj["endpoints"])
    for service in obj["services"]:
        for clause in service["rules"]:
            key = (rulec.canonical_name(clause["domain"]), clause["port"], clause["evidence"])
            target = exact if clause["match"] == "exact" else children
            target[key] = 0 if key in target else service["id"]
            count += 1
    names = {service["id"]: service["name"] for service in obj["services"]}
    return Catalog(obj["version"], len(obj["services"]), count, exact, children, names)


def comparison(rows, baseline: Catalog, candidate: Catalog, window: Totals) -> list[str]:
    base, cand, baseline_mismatch, candidate_mismatch, eligible = (Totals() for _ in range(5))
    # These five result buckets are disjoint and cover all replayed records.
    changes = {label: Totals() for label in ("候选新增命中", "候选丢失命中", "候选改判",
                                              "同一服务命中", "两版均未命中")}
    for row in rows:
        key, observed = row["_key"], row["_id"]
        if key is None:
            a = b = observed
        else:
            eligible.add(row)
            a, b = baseline.lookup(key), candidate.lookup(key)
            if a != observed:
                baseline_mismatch.add(row)
            if b != observed:
                candidate_mismatch.add(row)
            if a == b:
                label = "同一服务命中" if a else "两版均未命中"
            elif not a:
                label = "候选新增命中"
            elif not b:
                label = "候选丢失命中"
            else:
                label = "候选改判"
            changes[label].add(row)
        if a:
            base.add(row)
        if b:
            cand.add(row)
    lines = [
        "## 本地规则库同窗比较", "",
        f"基线版本 {baseline.version}，候选版本 {candidate.version}。两份目录均通过规则编译器校验。",
        f"只重放 {eligible.count:,} 条主机证据，共 {eligible.size:,} B。"
        f"其余 {window.count - eligible.count:,} 条保留观察归属，计入整窗覆盖，排除在变化表外。",
        "按服务 ID 比较，跨服务同键冲突记为未命中。未重放端点、握手解析和学习逻辑。", "",
        "| 范围 | 连接数 | 占导出连接 | 上下行合计（B） | 占导出字节 |",
        "|---|---:|---:|---:|---:|",
        metric("基线重放后已识别", base, window), metric("候选重放后已识别", cand, window), "",
        "### 净识别变化", "",
        "用候选库的已识别量减去基线库的已识别量。负值表示候选库在同一批记录中识别到的连接或字节更少。"
        "这些数字只反映规则覆盖的变化，样本中的总流量保持不变。", "",
        "| 范围 | 连接数变化 | 上下行合计变化（B） |",
        "|---|---:|---:|",
        f"| 候选相对基线 | {signed_value(cand.count - base.count)} | "
        f"{signed_value(cand.size - base.size)} |", "",
        "### 重放结果明细", "",
        "新增指仅候选库命中，丢失指仅基线库命中，均与导出时的归属无关。"
        "改判指两版均命中但服务 ID 不同，不影响净识别量。", "",
        "| 变化 | 连接数 | 占重放连接 | 上下行合计（B） | 占重放字节 |",
        "|---|---:|---:|---:|---:|",
        *(metric(label, value, eligible) for label, value in changes.items()), "",
        f"基线与观察归属不符 {baseline_mismatch.count:,} 条，共 {baseline_mismatch.size:,} B。"
        f"候选与观察归属不符 {candidate_mismatch.count:,} 条，共 {candidate_mismatch.size:,} B。"
        "这些项目可能与变化表重叠，不累加。导出未注明当时的规则版本，不能据此判定引擎出错。", "",
    ]
    renamed = sum(sid in candidate.names and candidate.names[sid] != name
                  for sid, name in baseline.names.items())
    if renamed:
        lines.insert(4, f"检测到 {renamed:,} 个同 ID 服务名称变化，本报告仍按服务 ID 比较，不把名称变化当作改判。")
    return lines


def selected(rows: list[dict], predicate) -> Totals:
    return totals(row for row in rows if predicate(row))


def private_host_groups(rows: Iterable[Mapping]) -> dict[tuple[str, int, str], Totals]:
    """Aggregate unknown records with a replayable, validated host key.

    replay_key already checks the TCP evidence, reason, destination port
    and ASCII DNS grammar. The grammar also excludes IP literals.
    """
    groups: dict[tuple[str, int, str], Totals] = {}
    for row in rows:
        if row["_id"] != 0:
            continue
        key = row["_key"]
        if key is None:
            continue
        group = groups.setdefault(key, Totals())
        group.add(row)
    return groups


def summarize(rows: list[dict], baseline: Optional[Catalog] = None,
             candidate: Optional[Catalog] = None, top: int = DEFAULT_TOP,
             private_hosts: bool = False) -> str:
    require(rows and 0 < top <= MAX_TOP and (baseline is None) == (candidate is None))
    window = totals(rows)
    known = selected(rows, lambda row: row["_id"] != 0)
    unknown = selected(rows, lambda row: row["_id"] == 0)
    replayable_unknown = selected(rows, lambda row: row["_id"] == 0 and row["_key"] is not None)
    udp = selected(rows, lambda row: row["_id"] == 0 and row["proto"] == "udp")
    udp6 = selected(rows, lambda row: row["_id"] == 0 and row["proto"] == "udp" and row["_dst"].version == 6)
    groups: dict[tuple, UdpGroup] = {}
    for row in rows:
        if row["_id"] or row["proto"] != "udp":
            continue
        key = (row["_src"], row["_ifindex"], row["_dst"], row["_sport"])
        group = groups.setdefault(key, UdpGroup(family=row["_dst"].version))
        group.add(row)
    scoped = any(row["_ifindex"] is not None for row in rows)
    theoretical = Totals(known.count + replayable_unknown.count,
                         known.up + replayable_unknown.up,
                         known.down + replayable_unknown.down)
    lines = [
        "# FlowLoom 离线覆盖与规则上限报告", "",
        ("**私有报告，含主机名和目标端口，请勿直接分享。**" if private_hosts else
         "报告省略地址、端口值、主机名、MAC、进程、应用编号及指纹。"),
        "报告只统计本次 LuCI 导出的 L0 滚动窗口记录。",
        "L0 字节不能代表全天 WAN 流量，覆盖率不能代表识别准确率。", "",
        "## 流量覆盖", "",
        "| 范围 | 连接数 | 占导出连接 | 上下行合计（B） | 占导出字节 |",
        "|---|---:|---:|---:|---:|",
        metric("全部", window, window), metric("已识别", known, window), metric("未识别", unknown, window), "",
        "## 域名证据与扩库上限", "",
        "主机证据只接受 TCP 的真实 TLS SNI 或 HTTP Host。ECH 外层域名、端口提示、无证据和格式异常记录不会进入重放。",
        "假设保留所有已识别记录，且未知记录中有可重放主机证据的部分全部命中。实际增量可能更低。", "",
        "| 项目 | 连接数 | 占导出连接 | 上下行合计（B） | 占导出字节 |",
        "|---|---:|---:|---:|---:|",
        metric("理论最大已识别", theoretical, window),
        metric("理论最大新增", replayable_unknown, window), "",
        "这里的理论最大新增只针对当前导出中尚未识别且具有有效主机证据的记录。UDP、ECH、无证据和协议解析失败记录不计入该上限。", "",
        "## 未识别记录", "",
        "| 范围 | 连接数 | 占未知连接 | 上下行合计（B） | 占未知字节 |",
        "|---|---:|---:|---:|---:|",
        metric("可重放主机证据", replayable_unknown, unknown),
        metric("全部未知 UDP", udp, unknown), metric("未知 IPv6 UDP", udp6, unknown), "",
        "## 未识别 UDP 集中度", "",
        ("按客户端、接口、对端和源端口联合分组。" if scoped else
         "导出没有接口编号，按单接口统计。跨接口合并的旧导出可能混组，分组依据为客户端、对端和源端口。"), "",
        f"共 {len(groups):,} 组，按字节量降序显示前 {min(top, len(groups)):,} 组。", "",
        "| 排名 | 地址族 | 连接数 | 不同目标端口数 | 上传（B） | 下载（B） | 合计（B） | 占未知字节 | 占未知 UDP 字节 |",
        "|---:|---|---:|---:|---:|---:|---:|---:|---:|",
    ]
    ranked = sorted(groups.values(), key=lambda group: group.size, reverse=True)
    for rank, group in enumerate(ranked[:top], 1):
        lines.append(f"| {rank} | IPv{group.family} | {group.count:,} | {len(group.ports):,} | "
                     f"{group.up:,} | {group.down:,} | {group.size:,} | "
                     f"{share(group.size, unknown.size)} | {share(group.size, udp.size)} |")
    multi = [group for group in ranked if len(group.ports) > 1]
    volume = sum(group.size for group in multi)
    lines += ["", f"多目标端口组 {len(multi):,} 组，共 {volume:,} B，"
              f"占未知 UDP 字节 {share(volume, udp.size)}。"]
    if ranked:
        top1 = ranked[0].size
        top5 = sum(group.size for group in ranked[:5])
        top10 = sum(group.size for group in ranked[:10])
        lines.append(f"最大组占未知 UDP 字节 {share(top1, udp.size)}。前 5 组占 {share(top5, udp.size)}，前 10 组占 {share(top10, udp.size)}。")
    if baseline is not None and candidate is not None:
        lines.extend(["", *comparison(rows, baseline, candidate, window)])
    if private_hosts:
        ranked_hosts = sorted(private_host_groups(rows).items(),
                              key=lambda item: (-item[1].size, item[0]))
        lines += ["", "## 未识别主机线索（仅限本地）", "",
                  "每组按主机名、TCP 目标端口和证据类型合并。主机名可能透露访问习惯或内部信息。", "",
                  f"共 {len(ranked_hosts):,} 组，按字节量降序显示前 {min(top, len(ranked_hosts)):,} 组。", "",
                  "| 排名 | 主机名 | 目标端口 | 证据 | 连接数 | 占未知连接 | 上下行合计（B） | 占未知字节 |",
                  "|---:|---|---:|---|---:|---:|---:|---:|"]
        for rank, (key, group) in enumerate(ranked_hosts[:top], 1):
            host, port, evidence = key
            lines.append(f"| {rank} | `{host}` | {port} | {evidence} | {group.count:,} | "
                         f"{share(group.count, unknown.count)} | {group.size:,} | "
                         f"{share(group.size, unknown.size)} |")
    lines += ["", "## 解释边界", "",
              "目标端口数量、集中度和主机证据只能帮助安排排查顺序。它们不能单独证明应用、进程、连接时长或隧道内部协议。",
              "导出可能来自筛选后的 LuCI 视图，L0 滚动窗也可能覆盖旧记录。不要把多次重叠导出直接相加。"]
    return "\n".join(lines) + "\n"


class SafeParser(argparse.ArgumentParser):
    def error(self, message):
        # argparse normally echoes invalid arguments, including private paths.
        raise ValueError("invalid command")


def main(argv=None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    cli = SafeParser(prog="coverage_report.py", allow_abbrev=False,
                     description="离线汇总 FlowLoom 明细，默认输出脱敏的 Markdown 报告。")
    cli.add_argument("export", nargs="?", help="本地 CSV、NDJSON 或 JSON 导出")
    cli.add_argument("--input", help="也可用此选项指定导出文件")
    cli.add_argument("--output", help="新建 .md 文件，省略时输出到终端")
    cli.add_argument("--baseline", help="完整基线目录 JSON，须与 --candidate 同用")
    cli.add_argument("--candidate", help="完整候选目录 JSON，须与 --baseline 同用")
    cli.add_argument("--top", type=int, default=DEFAULT_TOP, help="每张排行的显示数量，默认 15，范围 1 至 50")
    cli.add_argument("--private-hosts", action="store_true",
                     help="列出未识别的主机名和端口，必须用 --output 指定全新的本地 .md 文件")
    try:
        args = cli.parse_args(argv)
        require((args.export is None) != (args.input is None) and 0 < args.top <= MAX_TOP)
        require((args.baseline is None) == (args.candidate is None))
        require(not args.private_hosts or args.output is not None)
        destination = output_path(args.output) if args.output is not None else None
        rows = read_rows(safe_path(args.input or args.export))
        baseline = load_catalog(safe_path(args.baseline)) if args.baseline is not None else None
        candidate = load_catalog(safe_path(args.candidate)) if args.candidate is not None else None
        result = summarize(rows, baseline, candidate, args.top, args.private_hosts).encode("utf-8")
        if destination is not None:
            with open(destination, "xb", opener=lambda path, flags: os.open(path, flags, 0o600)) as stream:
                stream.write(result)
        else:
            sys.stdout.buffer.write(result)
        return 0
    except (OSError, ValueError, KeyError, TypeError, csv.Error, OverflowError, RecursionError):
        sys.stderr.buffer.write("未完成报告。请检查参数、本地导出、完整目录和输出文件是否已存在。\n".encode("utf-8"))
        return 2


if __name__ == "__main__":
    sys.exit(main())
