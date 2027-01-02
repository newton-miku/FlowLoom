#!/usr/bin/env python3
"""Offline UI contract checks. No network and no device access."""
from pathlib import Path
import json
import re

ROOT = Path(__file__).resolve().parents[1]
required = [
    ROOT / "htdocs/luci-static/resources/flowloom/app.js",
    ROOT / "htdocs/luci-static/resources/flowloom/model.js",
    ROOT / "htdocs/luci-static/resources/flowloom/render.js",
    ROOT / "htdocs/luci-static/resources/flowloom/icons.js",
    ROOT / "htdocs/luci-static/resources/flowloom/identity.js",
    ROOT / "htdocs/luci-static/resources/flowloom/style.css",
    ROOT / "htdocs/luci-static/resources/flowloom/page.js",
    ROOT / "htdocs/luci-static/resources/view/flowloom/index.js",
    ROOT / "root/usr/share/luci/menu.d/luci-app-flowloom.json",
    ROOT / "root/usr/share/rpcd/acl.d/luci-app-flowloom.json",
    ROOT / "index.html",
]
for path in required:
    assert path.is_file(), f"missing {path}"

contract = json.loads((ROOT / "tests/contract.json").read_text(encoding="utf-8"))
assert contract["rpc_object"] == "flowloom"
assert contract["detail_seconds"] == {"min": 0, "max": 604800}
assert contract["http_diag_seconds"] == [0, 300] and contract["http_samples_max_rows"] == 64
assert contract["trace_diag_seconds"] == [0, 60] and contract["trace_samples_max_rows"] == 16
assert contract["trace_capacity_per_protocol"] == [32, 64, 128]
assert contract["records_page_max_rows"] == 64 and contract["records_max_rows"] == 256
assert contract["detail_rows"] == ["auto"] + [str(2 ** n) for n in range(8, 15)]

menu = json.loads((ROOT / "root/usr/share/luci/menu.d/luci-app-flowloom.json").read_text(encoding="utf-8"))
acl = json.loads((ROOT / "root/usr/share/rpcd/acl.d/luci-app-flowloom.json").read_text(encoding="utf-8"))
assert menu["admin/flowloom"]["action"]["type"] == "firstchild"
keys = {"overview": "dashboard", "network": "services", "diagnostics": "unknown",
        "rules": "rules", "admin": "capture"}
assert [menu[f"admin/flowloom/{key}"]["order"] for key in keys] == [10, 20, 30, 40, 50]
aliases = {"admin/network/flowloom": "admin/flowloom/overview"}
for key, name in keys.items():
    node = menu[f"admin/flowloom/{key}"]
    view = node["action"]["path"]
    assert node["title"] and node["action"] == {"type": "view", "path": f"flowloom/{name}"}
    assert (ROOT / "htdocs/luci-static/resources/view" / (view + ".js")).is_file(), view
    if name != key:
        aliases[f"admin/flowloom/{name}"] = f"admin/flowloom/{key}"
for old, new in aliases.items():
    assert "title" not in menu[old] and menu[old]["action"] == {"type": "alias", "path": new}
    assert menu[old]["depends"] == menu[new]["depends"] == {"acl": ["luci-app-flowloom"]}
assert "luci-app-flowloom" in acl
read = acl["luci-app-flowloom"]["read"]["ubus"]["flowloom"]
write = acl["luci-app-flowloom"]["write"]["ubus"]["flowloom"]
assert set(read) == set(contract["read"]), (read, contract["read"])
assert set(write) == set(contract["write"]), (write, contract["write"])
assert set(read) == {"status", "catalog", "rule_status", "wan_status"} and set(read).isdisjoint(write)
assert {"history", "visits", "http_diag", "http_samples", "trace_diag", "trace_samples"} <= set(write)
assert "rule_upload" in write and contract["rule_upload_params"] == ["session", "offset", "size", "data"]

for file_name, texts in {
    "app.js": ["require baseclass", "baseclass.extend", "render.js", "mwrtMenu", "rerender"],
    "model.js": ["serialize", "buildPolicy"],
    "render.js": ["FlowLoomUI", "route-plan", "data-fl-p"],
    "index.js": ["require flowloom.app as app", "L.hasViewPermission"],
    "page.js": ["baseclass.extend", "flowloom.app as app", "L.hasViewPermission"],
}.items():
    text = (ROOT / ("htdocs/luci-static/resources/flowloom/" + file_name if file_name not in {"index.js"} else "htdocs/luci-static/resources/view/flowloom/index.js")).read_text(encoding="utf-8")
    for needle in texts:
        assert needle in text, f"missing {needle} in {file_name}"

for path in ROOT.rglob("*"):
    if path.is_file() and any(part in {".local", "node_modules", "build"} for part in path.parts):
        continue
    if path.suffix in {".js", ".html", ".css", ".json"}:
        text = path.read_text(encoding="utf-8", errors="ignore")
        assert not re.search(r"https?://(?!example\\.invalid)", text), f"external URL in {path}"

for page in ("dashboard", "services", "unknown", "rules", "capture", "routes"):
    path = ROOT / "htdocs/luci-static/resources/view/flowloom" / (page + ".js")
    assert path.is_file() and "page.create(" in path.read_text(encoding="utf-8")

policy_menu = ROOT.parent / "openwrt/root/usr/share/luci/menu.d/flowloom-policy.json"
assert policy_menu.is_file()
optional = json.loads(policy_menu.read_text(encoding="utf-8"))
assert optional["admin/flowloom/routes"]["action"]["path"] == "flowloom/routes"

print(f"ui contract ok: {len(required)} files")
