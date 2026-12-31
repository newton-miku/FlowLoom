# FlowLoom UI

这是 FlowLoom 的轻量中文管理界面。`index.html` 是不依赖 OpenWrt 的离线演示，使用全是合成的服务、设备、域名和端点。生产页面通过 LuCI 的认证会话调用本机 `flowloom` ubus 对象，不打开额外的管理端口。

## 页面

- **概览** 展示固定快照、引擎能力、服务数量、未知原因和资源状态。
- **服务与设备** 分开展示目标服务与客户端设备。没有独立进程证据时，不把服务名写成发起应用。
- **其他 / 未识别** 展示域名、目标 IP、协议、端口、原因和证据，可在本地导出 CSV。导出只使用当前明细快照。
- **线路与分流** 展示出口健康、连接数、字节和策略配置，支持预览、应用和停止接管。
- **规则与诊断** 展示只读规则目录和加载版本。
- **采集与隐私** 控制观察、资源档位、学习和限时明细。明细默认关闭，关闭或到期清空。

## 后端契约

页面调用 `flowloom.status()` 和 `catalog()` 作为只读概览。获得写权限的管理员才会请求 `records()`, `policy()`, `settings()` 以及写方法 `configure(enabled, interface, profile, mode, learning, http)`, `detail(seconds)`, `route(action, config)`。所有敏感读取和写操作都由 rpcd ACL 保护，写方法返回 `{ ok, message }`。`http` 控制明文 HTTP Host 识别，默认关闭。`detail` 的范围是 `0..604800` 秒，`0` 表示关闭并清空。`last=0` 代表时间未知。

## 目录

- `htdocs/luci-static/resources/flowloom/app.js` 渲染器、导出和交互。
- `htdocs/luci-static/resources/flowloom/style.css` 样式，手机/桌面/深色适配。
- `htdocs/luci-static/resources/view/flowloom/index.js` LuCI RPC 绑定。
- `root/usr/share/luci/menu.d/luci-app-flowloom.json` 菜单。
- `root/usr/share/rpcd/acl.d/luci-app-flowloom.json` ACL。

策略基础配置器生成固定格式 `lan IFACE PREFIX`、`reserves 24 1000 11000`、六字段 `wan ID NAME IFACE GATEWAY LOCAL SOURCE_PREFIX`、`group`、`rule`、`service`、`fallback` 和 `default`。高级文本框保留手工调整能力。内置服务编号为 1001 GitHub、1002 飞书、1003 豆包。

UI 不携带私有路由器日志、厂商规则文件、真实域名访问记录或应用图标。服务目录由 FlowLoom 的公开规则包提供。
