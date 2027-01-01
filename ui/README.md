# FlowLoom UI

这是 FlowLoom 的轻量中文管理界面。`index.html` 是不依赖 OpenWrt 的离线演示，使用合成的服务、设备、域名和端点，打开时模拟已有 1 小时的剩余明细采集时间。生产页面通过 LuCI 的认证会话调用本机 `flowloom` ubus 对象，不打开额外的管理端口。

## 页面

- **仪表盘** 展示总流量、实时上传下载速率、应用分类、应用排行、设备排行和引擎状态。分类账目只在核心同时提供已计量和未识别字节时展示，避免把尚未完成判定的接口流量误算成某个应用。
- **服务与设备** 分开展示目标服务与客户端设备。没有独立进程证据时，不把服务名写成发起应用。
- **其他 / 未识别** 展示域名、目标 IP、协议、端口、原因和证据，可导出所有匹配页的 CSV 或 NDJSON。页面按服务、目标 IP、协议和端口归并本页中的已识别端点。
- **线路与分流** 展示出口健康、接口收发字节和策略配置，支持预览、应用和停止接管。
- **规则与诊断** 展示规则目录、版本、观察损失和未识别原因。可在主因和细分之间切换。细分已含在“缺少证据”和“无端点规则”主因内，两组不相加。上下行字节齐全且有流量时，按合计流量降序排列，横条表示该原因在当前组的流量占比。旧版数据缺少字节时，改按连接数排序并计算占比。采样限额、内核流表满、核心拒收和其他观察损失构成概览中的总数。流表淘汰和采样池满单列。观察损失不能用来判断转发丢包。
- **采集与隐私** 控制观察、资源档位、学习和限时明细。明细默认关闭，关闭或到期清空。

各页面继承 LuCI 全局外观，使用宿主主题的表面和文字颜色。优先读取 `data-darkmode` 和 `data-theme`，宿主没有指定时跟随系统浅深色偏好。页面不单独存储外观设置。

## 统计范围

仪表盘按引擎本次启动以来的流量累计。页面用浏览器本地时间和引擎运行秒数估算启动时刻，重启后重新累计。与其他统计工具比对时，请先对齐观察接口和起止时间。

- **TCX 可见流量** 来自观察点的上下行计数。硬件加速路径可能绕过观察点，因此这个值可能比 WAN 物理口小。绕过的流量不会被列为未识别。
- **已计量总流量** 为进入核心逐流统计的上下行合计。观察器和核心更新时刻不同，观察损失也可能造成差异。账目不完整时，页面改用明确标注的 TCX 可见量。
- **已识别占比** 用已识别字节除以已计量字节。仅计数、账目不完整或分母为零时显示横线。运行状态中另列已识别流量和运行时长。

## 查看和导出明细

管理员可点击仪表盘的设备排行、应用排行、分类圆环和图例，或点击“服务与设备”里的设备和服务行。打开对话框不会启动采集。只有核心在线且剩余采集时间有效时，才会按需读取最近的记录。只读会话仅显示匿名汇总。

手机上先看明细表前两列的目标、协议和目标端口，横向滑动可查看客户端与识别证据。

核心先按应用编号、类别中的服务列表或客户端地址筛选，再分页返回。浏览器再次核对范围。“其他已识别”只包含图例折叠的已识别类别。“未识别”只包含服务编号为 0 的记录。设备明细按观察接口区分同一 IP 或 MAC，允许在一个接口内合并同一 MAC 的多个地址。设备详情可查看每个地址的客户端编号、上下行、总流量和连接数。读取前后会复核运行周期、观察接口和地址归属，排除无法确定归属的地址。

开启和停止需要等待核心确认。每次点击“开启 7 天”或“续至 7 天”，核心从确认时开始计时 604800 秒。到期后自动停止明细采集并清空记录，汇总统计可继续运行。正常重启也会清空明细。升级时若管理员事先准备了一次性恢复快照，核心可以在剩余时限内恢复它。

“采集与隐私”显示 **状态未知** 或 **停止尚未确认** 时，浏览器已清除本页明细缓存，但核心仍可能在采集。页面可见时会每 15 秒自动复查，也可手动刷新。复查不会开启或续期，也不会读取明细记录。若需停止，可重试“停止并清空”，等核心在线并确认剩余时间为零后再核对“已关闭”。

核心按需分配明细环形缓冲。“采集与隐私”提供自动或 256 至 16,384 条的倍增档位。上限按总内存和当前可用内存确定，页面给出明细数组估算与实际生效容量，不含其他引擎内存。内存紧张时核心可自动降档或停止明细采集。旧版接口仅显示最近 256 条。`evicted` 表示已覆盖条数。7 天是采集时限，繁忙网络中旧记录可能提前被覆盖。关闭对话框会清空其中的记录和搜索词。页面检测到停止、到期或读取失败时会清空明细缓存。已下载的文件由用户自行管理。

每页最多 32 条。遇到匹配项很少的情况，页面可继续向后查找。导出按每批最多 64 条重读整个筛选窗口，按序号去重并按新到旧输出。导出过程中如未读记录被覆盖、采集到期、窗口改变或设备地址归属丢失，则取消导出，避免误交付不完整结果。

明细页按当前筛选展示本页中重复次数最多的五组未识别目标。每组的观察接口、客户端、目标 IP、传输协议、目标端口、主机名、证据、主原因和细分原因均相同。缺少主机名的连接不会借用同一 IP 上其他连接的域名。可搜索中文描述或原始代码，例如输入 `udp_443` 查找未匹配端点规则的 UDP 443 流量，输入 `缺少证据 SYN-ACK` 查找采样期间未见有效 SYN-ACK 的连接。

CSV 和 NDJSON 都按当前筛选逐条导出，保留源端口和原始原因代码。前 14 列顺序不变，细分原因 `gap` 在第 15 列，多接口记录末尾另附 `ifindex`。旧版记录缺少 `gap` 时与空字符串同组，两种格式都将该值导出为空字符串。主原因 `reason` 保持原值。

## 设备名称、品牌和类型

仪表盘和“服务与设备”按已计量流量列出客户端。只读会话看到匿名编号。管理员页面会额外调用 `devices()`，用本机邻居表、DHCP 租约和可选的固件备注补充设备信息。同一 MAC 的 IPv4 与 IPv6 记录合并显示。切换观察接口或重启核心后，页面会丢弃旧设备映射。缺少网桥转发表或无线信息时，接入方式和速率可能留空。

设备详情分开显示品牌、类型、各自的判断依据和 MAC 登记厂商。品牌优先采用能识别出品牌的手动备注，其次是主机名中的明确产品型号、指向整机厂商的 MAC 前缀（OUI），最后才参考普通品牌名和生态名称。例如 `lumi-acpartner` 和 `yeelink-light` 配合小米 OUI 时显示“小米”，类型仍可由主机名判断为“智能设备”。若只查到英特尔、乐鑫等组件厂商，页面会单独列出登记厂商。私有 MAC 跳过 OUI 查询。

这些判断只用于展示。浏览器使用内置的 IEEE MA-L 前缀子集，本地查询无需上传客户端地址。主机名可以自定义，设备也可能更换网卡或随机化 MAC，品牌和类型仅供参考。

## 后端契约

页面调用 `flowloom.status()` 和 `catalog()` 作为只读概览。管理员可用 `devices()`、`interfaces()`、`records_page(cursor, limit, scope, ids, clients, query)`、`policy()` 和 `settings()`。旧核心使用 `records()` 和单接口选择。写方法为 `configure(enabled, interface, profile, mode, learning, http, detail_rows)`、`detail(seconds)`、`route(action, config)`。所有敏感读取和写操作都由 rpcd ACL 保护，写方法返回 `{ ok, message }`。布尔参数必须使用 JSON 布尔值，rpcd 将其保存成 1 或 0。`http` 控制明文 HTTP Host 识别，默认关闭。`detail` 的范围是 `0..604800` 秒，`0` 表示关闭并清空。`last=0` 代表时间未知。

## 目录

- `htdocs/luci-static/resources/flowloom/app.js` LuCI 资源加载器。
- `htdocs/luci-static/resources/flowloom/identity.js` 设备品牌和类型推断。可用 `tools/build_identity.py` 从 IEEE MA-L 数据更新前缀索引。
- `htdocs/luci-static/resources/flowloom/model.js` 策略生成、筛选、端点归并与导出。
- `htdocs/luci-static/resources/flowloom/render.js` 页面渲染与交互。
- `htdocs/luci-static/resources/flowloom/style.css` 样式，手机/桌面/深色适配。
- `htdocs/luci-static/resources/flowloom/page.js` LuCI 原生页面工厂和 RPC 绑定。
- `htdocs/luci-static/resources/view/flowloom/*.js` 原生菜单的独立页面入口。
- `root/usr/share/luci/menu.d/luci-app-flowloom.json` 菜单。
- `root/usr/share/rpcd/acl.d/luci-app-flowloom.json` ACL。

## 安装和首次使用

安装 `flowloom-core` 和 `luci-app-flowloom` 后，从 LuCI 的 **应用识别** 一级菜单打开仪表盘。菜单结构沿用策略路由的原生 LuCI 方式，仪表盘、服务与设备、其他 / 未识别、规则与诊断、采集与隐私各自是独立页面。旧的 **网络 → FlowLoom** 地址保留为兼容别名。只读会话可以查看概览、服务与设备、规则与诊断。管理员还可以采集明细并导出 CSV 或 NDJSON。安装可选的 `flowloom-policy` 后，LuCI 自动增加“线路与分流”菜单项。

- 核心默认读取 `/etc/config/flowloom.settings`，新安装使用 `enabled=0`、`interface=`、`profile=small`、`mode=observe`、`learning=0`、`http=0`、`detail_rows=auto`。安装不会自动启动核心。已有 conffile 中明确保存的 `enabled=1` 或 `enabled=true` 会继续运行。请核对 `/etc/init.d/flowloom status`、`logread -e flowloom` 和实际流量下页面的计数变化。
- 新装时“观察接口”预选固件推荐的局域网接口。确认覆盖范围后再启用。可选数量由核心决定，最多四个，禁止同时选择网桥和被它覆盖的成员端口。外网和其他不能使用的接口标注原因，多接口时后续连接学习自动关闭。
- “保存并应用”会立即重启核心服务，重启会清空明细。核心关闭时不能开启 7 天明细，停止核心也不会撤销已应用的策略。
- 内存紧张的 128 MiB 设备可先试 `tiny` 和“仅计数”。两种模式都需要成功挂载 TCX 才能实时统计。硬件 NAT、WED 等可能绕过观察点，页面只统计观察到的报文。FlowLoom 不会修改硬件加速开关。
- 当前 SDK 目标为 OpenWrt 24.10.5 mediatek/filogic、`aarch64_cortex-a53`。运行还需要内核启用 TCX、BPF 系统调用、环形缓冲和哈希表自旋锁，以及支持 TCX 的 libbpf。其他固件仍需单独验证。

## 配置线路与应用分流

首次接管前，备份当前配置并保留本地或带外管理通道。示例使用文档保留网段，请替换成实际接口、LAN 网段、WAN 本机地址和网关。核对已有 mwan3、PBR、代理和防火墙使用的标记位、路由表、规则优先级。

1. **生成策略文本** 会用表单值重建高级文本草稿。打开或刷新页面不会把表单默认值写入已有策略。基础配置器覆盖双 WAN IPv4 场景，生成 `reserves 24 1000 11000`、加权随机组 `dual` 和主备组 `backup`。WAN 行的 metric 固定为 100，组成员使用独立优先级。“附加目标网段”填 `0.0.0.0/0` 会跳过额外路由，填写其他网段会在对应 WAN 路由表增加指向该网段的目标路由。
2. **检查高级文本** 时可以补充 `probe` 行。未配探测的线路一律视为健康。组内权重决定新连接选线概率，实际字节占比受连接大小和持续时间影响。
3. **应用分流** 需要在“采集与隐私”开启“观察”和“后续连接允许学习”，保存并重启核心。当前仅对无 VLAN 标签的 IPv4 TCP 连接生成学习记录，要求服务允许学习，默认覆盖 443 和 853 端口。开启明文 HTTP Host 后还会采样 80 端口，前缀可能包含敏感请求头。监控刷新后，学习结果只影响同一客户端访问相同目标 IP、协议和端口的新连接。
4. **检查匹配顺序** 时注意静态规则 `rule` 优先，其次是已学习的应用 `service`、兜底规则 `fallback` 和默认组 `default`。新表单默认关闭静态规则，启用服务 1001（GitHub）和 TCP 443 兜底规则。两者初始均选 `dual`，如希望 GitHub 单独走主备线路，可将应用组改为 `backup`。已有策略若包含通用 TCP 443 静态规则，仍会优先匹配该规则。需要应用优先时可手动将该条件移至 `fallback`。
5. **预览** 只运行 `plan`，无法检验真实线路连通性。**应用** 先校验配置，再对未活动策略执行 `apply` 或对活动策略执行 `reload`。随后保存配置并启动监控。首次接管时如果保存或启动监控失败，页面会尝试撤销本次接管。既有策略重载后发生这类错误，已重载的路由会保留。请核查配置文件、接管状态和监控服务。

## 停止、恢复与卸载

- 全新安装策略包默认不接管。确认手工接管正常后，若要开机自动接管，执行 `/etc/init.d/flowloom-policy enable` 并创建 `/etc/flowloom-policy.autostart`。旧安装遗留的标记文件也会生效。
- **停止接管** 会停止监控、撤销本模块记录的路由及规则，保留配置和自动接管标记。变更 LAN 或 WAN 拓扑时先停止再重新配置。只改规则、服务映射或探测时可直接使用页面“应用”。没有自动接管标记时，重启策略服务可能先撤销策略，随后保持未接管。
- 若页面不可用，可执行 `/etc/init.d/flowloom-policy stop`，使用保存的拓扑和操作记录清理。即使磁盘上的配置已损坏，也可以尝试此操作。清理失败时保留 `/var/run/flowloom-policy/state` 并排查报错，避免清空共享路由表。此前手动停用的其他策略服务需要自行恢复。
- 永久取消接管或卸载前，先删除自动接管标记，再停止并禁用策略服务，确认清理成功。只卸载策略包时可保留识别和 UI。完整安装、恢复和卸载命令见 [OpenWrt 部署手册](../docs/OPENWRT.md)，配置语法见 [策略参考](../policy/README.md)。

UI 不携带私有路由器日志、厂商规则文件或真实域名访问记录。应用图标默认不随公开源代码提交。需要官方原图时，可在可信工作站按 [官方图标包说明](../docs/ICONS.md) 下载、校验和安装到路由器。已知的上一版完整图标包可直接增量升级。其他版本须先备份并移走旧目录。没有可选图标包时，页面优先使用固件自带的已核实图标，再显示中性占位。服务目录由 FlowLoom 的公开规则包提供。

## 离线回归

在项目根目录编译策略程序后运行以下命令。脚本通过临时目录中的模拟策略工具和监控服务测试写操作。Node 测试对真实策略程序仅调用只读的 `check`、`plan` 和 `ip`，验证默认应用优先级、已有配置保留和附加目标网段的路由输出。

```sh
make -C policy all
python3 ui/tests/check.py
python3 ui/tests/rpc_backend_check.py
python3 ui/tests/rpc_backend_run.py
python3 ui/tests/devices_test.py
node ui/tests/identity_test.js
node ui/tests/dashboard_test.js
node ui/tests/access_test.js
node ui/tests/policy_builder.js
node ui/tests/loader_test.js
node ui/tests/detail_test.js
node ui/tests/settings_test.js
node ui/tests/theme_test.js
node ui/tests/icons_test.js
node ui/tests/native_pages_test.js
python3 -B -S tools/build_icons.py --check
python3 -B -S ui/tests/install_icons_test.py
```

浏览器直接打开 `ui/index.html` 可试用多接口、容量和分页，地址末尾加 `?legacy` 可测试旧版接口。安装 `playwright-core` 和 Chrome 或 Chromium 后运行 `node ui/tests/access_browser.js`、`node ui/tests/layout_browser.js` 和 `node ui/tests/theme_browser.js`，检查明细、键盘操作、搜索、导出和不同视口的浅深色布局。`CHROME_PATH` 可指定浏览器。`FLOWLOOM_SCREENSHOTS` 指定截图目录。`FLOWLOOM_THEME_CSS` 可指向本地固件主题目录，内含 `cascade.css`、`mwrt-aurora-full.css`、`mwrt-aurora-chrome.css`。`FLOWLOOM_LOGOS` 可指向已校验的图标包，再运行 `node ui/tests/icons_browser.js` 检查原图解码和加载失败时的回退。

安装 OpenWrt jsonfilter 的主机可额外运行 `FLOWLOOM_TEST_REAL_JSONFILTER=1 python3 ui/tests/rpc_backend_run.py` 复核真实解析器。

运行 `node ui/tests/category_browser.js` 对比分类图例布局，检查小比例、长名称、合并类别与键盘焦点。按 [LuCI 菜单设计](../docs/LUCI_MENU_DESIGN.md) 准备本地静态资源后可额外运行 `node ui/tests/menu_browser.js` 验证 Aurora 原生菜单。截图名以 `category-`、`menu-`、`aurora-capture-`、`aurora-rules-`、`aurora-overview-` 和 `icons-` 区分场景。
