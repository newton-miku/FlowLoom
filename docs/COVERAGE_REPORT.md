# FlowLoom 离线覆盖报告

`tools/coverage_report.py` 把一次 LuCI 明细导出转换成 Markdown 报告。它在电脑上离线执行，无需连接路由器。默认报告省略原始地址、端口值、主机名、MAC、进程名、应用编号、规则编号和协议指纹。精确到字节的统计量仍可能透露使用习惯，分享前请检查。

## 一行用法

请使用 Python 3.9 或更新版本，在仓库根目录运行。工具复用 `engine/tools` 下的规则编译器与域名校验，无需安装第三方依赖。以下命令使用 `python3`。在 Windows 上可将它替换为 `python`。

    python3 -I -B tools/coverage_report.py --input flowloom-records.ndjson --output coverage.md

也可以把输入文件作为位置参数传入。

    python3 -I -B tools/coverage_report.py flowloom-records.csv

规则库同窗比较需要两个本地完整目录，两者必须一起提供。

    python3 -I -B tools/coverage_report.py --input flowloom-records.ndjson --baseline engine/rules/services.json --candidate expanded-services.json --output coverage-compare.md

`--top` 控制每张排行的显示数量，默认 15，允许 1 至 50。帮助信息通过 `--help` 查看。

需要定位值得补规则的域名时，可以明确开启私有主机线索。这个模式只允许写入新的本地
Markdown 文件，并且会在报告开头警告不要分享。

    python3 -I -B tools/coverage_report.py --input flowloom-records.ndjson --private-hosts --top 30 --output local-host-leads.md

它只汇总 `id=0`、TCP、原因允许重放、有效 TLS SNI 或 HTTP Host、合法 ASCII DNS
主机名的记录。IP 字面量、ECH 外层名称、缺少证据、非法名称、UDP 和已识别记录都会
过滤。按规范化主机名、目标端口和证据类型分组，表格给出连接数、字节数及其
在未知流量中的占比。默认模式仍然不输出任何主机名。已存在的输出文件、标准输出、URL、
UNC 路径和非 Markdown 路径都会拒绝。请将导出和报告放在本机的私有目录，避免网盘同步或网络挂载。

## 支持的导出

在 LuCI 的连接明细中选择全部记录，清空搜索和其他筛选，再点「导出 NDJSON」或「导出当前 CSV」。按应用或设备进入的详情页只导出满足当前筛选的记录。需要比较两个库时，请将同一份文件同时交给两个参数所指定的规则库。

- CSV 文件可以带 UTF-8 BOM
- NDJSON 文件每行一个 JSON 对象
- 额外支持本地 JSON 数组或 `{"rows":[...]}` 对象，允许携带 `evicted`

支持当前 LuCI 的字段，包括 `client`、`dst`、`sport`、`port`、`proto`、`host`、`id`、`name`、`reason`、`evidence`、`flows`、`up_bytes`、`down_bytes`、`last`、`gap`、`protocol` 和 `protocol_confidence`。每行代表一条连接，`flows` 必须为 1。包含 `ifindex` 的多接口导出不能和没有 `ifindex` 的单接口导出混合。

当前 LuCI 导出不提供唯一记录序号。若本地 JSON 另带 `seq`，工具会拒绝重复序号。相同五元组可能代表不同连接，因此会逐条统计。L0 是滚动窗口，旧记录可能已被覆盖。请勿拼接重叠导出，拼接可能导致重复计数。

## 报告分母

流量覆盖表的分母是本次导出的全部连接和全部字节。

已识别使用正数 `id`，未识别使用 `id=0`。字节为每条连接的上传和下载之和。分母为零时显示「—」。覆盖率仅描述本次样本中有归属的比例，无法据此推算全天 WAN 流量或识别准确率。

域名重放只接受 TCP 记录中标有 TLS SNI 或 HTTP Host 的主机名，且原因必须为 `none`、`no_rule` 或 `rule_conflict`。ECH 外层名称、端口提示、无证据、UDP、异常域名和目标端口 0 均排除。工具依据导出的证据字段工作，无法重新检查原始握手。

理论最大已识别假设当前已识别记录保持不变，且所有未识别但有可重放主机证据的记录都成功命中。理论最大新增只统计后者。它描述的是证据覆盖上限，不保证候选规则库一定能命中。

未知 UDP 组按客户端地址、接口编号、对端地址和源端口聚合。没有接口编号的旧导出按单接口统计。报告只输出地址族和匿名排名，不输出地址与端口值。每组显示连接数、不同目标端口数、上下行字节、占未知字节和占未知 UDP 字节。多目标端口组以及前 1、5、10 组集中度单独汇总。

## 规则库同窗比较

`--baseline` 和 `--candidate` 必须是完整服务目录 JSON。完整目录含 `version`、`namespace`、`services` 和 `endpoints` 四个顶层字段。`engine/rules/update.json` 是增量更新，需要先展开。

候选目录可以先用项目更新工具合并生成。

    python3 -B engine/tools/update_rules.py --source engine/rules/services.json --update engine/rules/update.json --json expanded-services.json --flr expanded.flr

比较前会调用项目规则编译器校验服务字段、域名规范、规则 ID、端口、证据、端点地址和全局重复。工具随后按 DIDX 的实际查找顺序重放同一份导出。

- 先查精确域名
- 未命中时按最长严格父域查找
- 端口和 TLS 或 HTTP 证据参与匹配
- 同一评分下跨服务冲突记为未命中
- 没有有效主机证据的记录保留导出中的观察归属

整窗重放后的覆盖率包含保留原归属的记录。报告用候选库的已识别量减去基线库的已识别量，分别给出连接数和字节数的净变化。正值表示识别量增加，负值表示减少。两项可以方向不同，样本中的总流量保持不变。

重放结果明细只统计可重放记录，每条恰好计入一类。

| 比较结果 | 基线库与候选库的命中情况 |
|---|---|
| 候选新增命中 | 仅候选库命中 |
| 候选丢失命中 | 仅基线库命中 |
| 候选改判 | 两版均命中，服务 ID 不同 |
| 同一服务命中 | 两版命中同一服务 ID |
| 两版均未命中 | 两版都没有服务归属 |

新增命中减去丢失命中等于净变化。改判只改变服务归属，已识别量保持不变。即使导出时已有服务归属，只要基线库未命中而候选库命中，仍会计为候选新增命中。请使用服务 ID 含义稳定的两个版本。同一 ID 改名会提示，但不算改判。

基线与观察归属不符、候选与观察归属不符会单独列示，不能与变化表累加。导出没有当时的规则版本，因此不一致不能单独证明运行时识别错误。重放不覆盖端点规则、握手解析、学习逻辑和连接追踪。

## 输入安全和容量

工具只接受本地普通文件。URL、UNC 路径、设备路径、目录、空文件、超大文件和不支持的扩展名都会拒绝。错误输出使用固定中文提示，不回显路径、参数、原始记录或解析堆栈。

- 导出上限为 16 MiB
- 单次导出最多 16,384 条记录
- 完整目录上限沿用编译器的 64 MiB
- 服务数量上限沿用编译器的 4,096
- 每张排行显示上限为 50
- 输出 Markdown 使用独占创建，已存在的文件不会覆盖

工具不会从网络加载规则，也不会访问设备。公开报告和测试应使用合成记录或用户明确允许公开的样本，避免把内部日志、地址、凭据和设备信息加入仓库。`--private-hosts` 输出属于本地诊断材料，不能直接上传或提交。

## 测试

合成回归测试覆盖 CSV、NDJSON、JSON、UTF-8 BOM、IPv4 和 IPv6、多接口隔离、UDP 多端口集中度、零分母、域名边界、精确规则、严格子域、端口和证据、ECH、规则冲突、同窗新增与丢失、改判、基线不符、候选相对基线净变化的正负值、容量限制、错误输入、默认脱敏，以及私有主机模式的格式筛选、域名聚合、端口和证据区分、排行限制、文件权限和输出防覆盖。

    python3 -I -B tests/coverage_report_test.py -v

测试不会联网，不读取真实设备记录，也不会写路由器。
