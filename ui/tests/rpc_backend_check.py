#!/usr/bin/env python3
from pathlib import Path
root = Path(__file__).resolve().parents[2]
script = (root / "openwrt/root/usr/libexec/rpcd/flowloom").read_text(encoding="utf-8")
for needle in ['status.json', 'records.json', 'catalog.json',
               'detail.request', 'write_settings', 'configure)', 'route_call',
               'policy_active', 'reload "$tmp"', 'policy_write stop', 'flock -n 9']:
    assert needle in script, needle
# Keep this contract check independent of whether the executable expansion is
# quoted. Quoting is preferred because FLOWLOOM_POLICY_BIN may be overridden
# by an integration test or a local install path containing spaces.
for action in ['status', 'plan', 'apply', 'stop']:
    assert (f'$POLICY_BIN {action}' in script or
            f'"$POLICY_BIN" {action}' in script or
            f'policy_write {action}' in script), action
assert 'stop "$POLICY_CONFIG"' not in script
assert 'CORE_INIT=${FLOWLOOM_CORE_INIT:-/etc/init.d/flowloom}' in script
assert 'CORE_INIT" restart' in script
assert '设置已保存，但核心服务启动失败' in script
assert 'accepted by local controller' not in script
assert 'policy) printf' not in script
assert "jsonfilter -t" in script and 'printf "%b"' not in script
assert 'sed -n' not in script[script.index('param()'):script.index('read_setting()')]
print("rpc backend contract ok")


