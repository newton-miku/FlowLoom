# FlowLoom UI

这是 FlowLoom 的轻量中文管理界面。`index.html` 是不依赖 OpenWrt 的离线演示，使用全是合成的服务、设备、域名和端点。生产页面通过 LuCI 的认证会话调用本机 `flowloom` ubus 对象，不打开额外的管理端口。

## 页面

- **概览** 展示固定快照、引擎能力、服务数量、未知原因和资源状态。
- **服务与设备** 分开展示目标服务与客户端设备。没有独立进程证据时，不把服务名写成发起应用。
- **其他 / 未识别** 展示域名、目标 IP、协议、端口、原因和证据，可在本地导出 CSV。同一服务的相同目标 IP、协议和端口会归并展示。导出使用筛选后的原始明细，保留每行的源端口。最多保留最近 256 条，7 天为采集时限，流量较多时旧记录会提前被覆盖。
- **线路与分流** 展示出口健康、接口收发字节和策略配置，支持预览、应用和停止接管。
- **规则与诊断** 展示只读规则目录和加载版本。
- **采集与隐私** 控制观察、资源档位、学习和限时明细。明细默认关闭，关闭或到期清空。

## 后端契约

页面调用 `flowloom.status()` 和 `catalog()` 作为只读概览。获得写权限的管理员才会请求 `records()`, `policy()`, `settings()` 以及写方法 `configure(enabled, interface, profile, mode, learning, http)`, `detail(seconds)`, `route(action, config)`。所有敏感读取和写操作都由 rpcd ACL 保护，写方法返回 `{ ok, message }`。布尔参数必须使用 JSON 布尔值，rpcd 将其保存成 1 或 0，基础设置在服务下次启动时生效。`http` 控制明文 HTTP Host 识别，默认关闭。`detail` 的范围是 `0..604800` 秒，`0` 表示关闭并清空。`last=0` 代表时间未知。

## 目录

- `htdocs/luci-static/resources/flowloom/app.js` LuCI 资源加载器。
- `htdocs/luci-static/resources/flowloom/model.js` 策略生成、筛选、端点归并与导出。
- `htdocs/luci-static/resources/flowloom/render.js` 页面渲染与交互。
- `htdocs/luci-static/resources/flowloom/style.css` 样式，手机/桌面/深色适配。
- `htdocs/luci-static/resources/view/flowloom/index.js` LuCI RPC 绑定。
- `root/usr/share/luci/menu.d/luci-app-flowloom.json` 菜单。
- `root/usr/share/rpcd/acl.d/luci-app-flowloom.json` ACL。

策略基础配置器生成固定格式 `lan IFACE PREFIX`、`reserves 24 1000 11000`、`wan ID NAME IFACE GATEWAY LOCAL SOURCE_PREFIX METRIC WEIGHT`、`group`、`rule`、`service`、`fallback` 和 `default`。基础配置器支持 dual 加权随机和 backup 主备两组，WAN 行的 metric 固定为 100，组成员优先级单独配置。主动探测需要在高级文本框补充 probe 行。预览只运行 plan。应用时先校验，再对活动策略执行 reload 或对未活动策略执行 apply。校验、应用或重载失败时保留原配置文件。策略应用成功并保存后启动监控，监控启动失败时会明确提示策略已生效。停止接管会停止监控并保留配置。内置服务编号为 1001 GitHub、1002 飞书、1003 豆包。

UI 不携带私有路由器日志、厂商规则文件、真实域名访问记录或应用图标。服务目录由 FlowLoom 的公开规则包提供。

## 离线回归

在项目根目录编译策略程序后运行以下命令。脚本通过临时目录中的模拟策略工具和监控服务测试写操作。Node 测试对真实策略程序仅调用只读的 check 和 plan。

```sh
make -C policy all
python3 ui/tests/check.py
python3 ui/tests/rpc_backend_check.py
python3 ui/tests/rpc_backend_run.py
node ui/tests/policy_builder.js
```

安装 OpenWrt jsonfilter 的主机可额外运行 `FLOWLOOM_TEST_REAL_JSONFILTER=1 python3 ui/tests/rpc_backend_run.py` 复核真实解析器。
