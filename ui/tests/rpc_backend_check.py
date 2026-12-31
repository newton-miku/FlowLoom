#!/usr/bin/env python3
from pathlib import Path
import re
root = Path(__file__).resolve().parents[2]
script = (root / "openwrt/root/usr/libexec/rpcd/flowloom").read_text(encoding="utf-8")
for needle in [
    'status.json', 'records.json', 'catalog.json', '$POLICY_BIN status',
    '$POLICY_BIN plan', '$POLICY_BIN apply', '$POLICY_BIN stop',
    'detail.request', 'write_settings', 'configure)', 'route_call',
]:
    assert needle in script, needle
assert 'accepted by local controller' not in script
assert 'policy) printf' not in script
print("rpc backend contract ok")


