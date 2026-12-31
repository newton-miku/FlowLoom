#!/usr/bin/env python3
"""Offline UI contract checks. No network and no device access."""
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parents[1]
required = [
    ROOT / "htdocs/luci-static/resources/flowloom/app.js",
    ROOT / "htdocs/luci-static/resources/flowloom/style.css",
    ROOT / "htdocs/luci-static/resources/view/flowloom/index.js",
    ROOT / "htdocs/luci-static/resources/view/flowloom/app.js",
    ROOT / "htdocs/luci-static/resources/view/flowloom/style.js",
    ROOT / "root/usr/share/luci/menu.d/luci-app-flowloom.json",
    ROOT / "root/usr/share/rpcd/acl.d/luci-app-flowloom.json",
    ROOT / "index.html",
]
for path in required:
    assert path.is_file(), f"missing {path}"

contract = json.loads((ROOT / "tests/contract.json").read_text(encoding="utf-8"))
assert contract["rpc_object"] == "flowloom"
assert contract["detail_seconds"] == {"min": 0, "max": 604800}

menu = json.loads((ROOT / "root/usr/share/luci/menu.d/luci-app-flowloom.json").read_text(encoding="utf-8"))
acl = json.loads((ROOT / "root/usr/share/rpcd/acl.d/luci-app-flowloom.json").read_text(encoding="utf-8"))
assert "admin/network/flowloom/overview" in menu
assert "luci-app-flowloom" in acl
read = acl["luci-app-flowloom"]["read"]["ubus"]["flowloom"]
write = acl["luci-app-flowloom"]["write"]["ubus"]["flowloom"]
assert set(contract["read"]).issubset(read)
assert set(contract["write"]).issubset(write)

app = (ROOT / "htdocs/luci-static/resources/flowloom/app.js").read_text(encoding="utf-8")
for text in ["status", "records", "policy", "settings", "catalog", "configure", "detail", "route", "data-fl-action=\"export\"", "CSV"]:
    assert text in app, f"missing UI contract {text}"
for path in ROOT.rglob("*"):
    if path.is_file() and any(part in {".local", "node_modules"} for part in path.parts):
        continue
    if path.suffix in {".js", ".html", ".css", ".json"}:
        text = path.read_text(encoding="utf-8", errors="ignore")
        assert not re.search(r"https?://(?!example\\.invalid)", text), f"external URL in {path}"

print(f"ui contract ok: {len(required)} files")
