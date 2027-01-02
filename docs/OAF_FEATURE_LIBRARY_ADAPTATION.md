# 从 OAF 的匹配逻辑设计 FlowLoom 规则

即使一条 OAF 特征同时指定了主机名、URI 和报文字节，主机名命中就可能返回结果。
参考 OAF 时，先确认**哪条分支实际决定归属**，再用产品专属资源验证候选规则。
应用 ID、分类和条件数见[样本与覆盖范围](OAF_COVERAGE_AUDIT.md#oaf-样本)，
新增主机见 [v10/v11 来源表](RULE_SOURCES_V10_V11.md)、[v12 来源表](RULE_SOURCES_V12.md)、
[v13 来源表](RULE_SOURCES_V13.md)、[v14/v15 镜像来源表](RULE_SOURCES_V14_V15.md)
与 [v16 镜像来源表](RULE_SOURCES_V16.md)。

## OAF 的匹配顺序

以下只描述 OpenAppFilter 提交 `282ea05`。[`fwx_match_feature`](https://github.com/destan19/OpenAppFilter/blob/282ea051b10a4c0ffc67037d631793b655c50b9d/oaf/src/fwx_main.c#L1727-L1785)
先检查 QUIC，命中即返回协议标签。其余路径按下表顺序尝试，首次命中即返回。

| 顺序 | 匹配路径 | 生效的条件 |
| --- | --- | --- |
| 1 | [连接主机名](https://github.com/destan19/OpenAppFilter/blob/282ea051b10a4c0ffc67037d631793b655c50b9d/oaf/src/fwx_main.c#L593-L653) | 用 Aho–Corasick 查非正则主机模式，检查规则指定的[协议、源端口和目标端口](https://github.com/destan19/OpenAppFilter/blob/282ea051b10a4c0ffc67037d631793b655c50b9d/oaf/src/fwx_main.c#L335-L369)。不再检查 URI 或载荷。 |
| 2 | [DNS 查询名](https://github.com/destan19/OpenAppFilter/blob/282ea051b10a4c0ffc67037d631793b655c50b9d/oaf/src/fwx_main.c#L655-L706) | 先查非正则主机模式，再查正则模式。这两步都跳过规则的协议和端口检查，命中时标记 `match_by_dns`。 |
| 3 | [逐条回退](https://github.com/destan19/OpenAppFilter/blob/282ea051b10a4c0ffc67037d631793b655c50b9d/oaf/src/fwx_main.c#L708-L730) | 跳过有非正则主机且无 URI 的条目。其余条目先核对协议和端口，再由 [`af_match_one`](https://github.com/destan19/OpenAppFilter/blob/282ea051b10a4c0ffc67037d631793b655c50b9d/oaf/src/fwx_main.c#L1656-L1686) 选择下面一个分支。 |

- **有主机或 URI** 时，[依次尝试连接主机、DNS 查询名、明文 HTTP 请求目标](https://github.com/destan19/OpenAppFilter/blob/282ea051b10a4c0ffc67037d631793b655c50b9d/oaf/src/fwx_main.c#L1602-L1654)，
  任一命中即可。全部失败也不会继续检查同一条目的偏移字节。
- **无主机和 URI，且有偏移条件** 时，[逐个检查当前报文的载荷字节](https://github.com/destan19/OpenAppFilter/blob/282ea051b10a4c0ffc67037d631793b655c50b9d/oaf/src/fwx_main.c#L1555-L1600)。
  负偏移从载荷末尾计算。所有位置都要匹配，若指定搜索串还要找到该串。
- **主机、URI 和偏移条件均为空** 时，协议和端口检查通过即可命中。

## FlowLoom 的识别路径

[内核观察程序](ARCHITECTURE.md#how-a-connection-is-handled)负责计量、有限采样和固定格式检查。
用户态的 [`flowloomd`](../app/flowloomd.c#L448-L526) 在 `observe` 模式下使用只读 FLR 规则镜像。

- **主机名**按精确名称或严格子域、证据类型和目标端口匹配。TCP 443、853 可检查 TLS SNI，
  TCP 80 的 HTTP Host 需要显式开启。看不到主机名时，增加主机规则无法补足证据。
- **公共 DNS 端点**按目标 IP、传输协议和端口识别服务商。命中端点无法得知查询的域名。
  TCP 853 和 [TCP 443](RULE_SOURCES_V17.md) 上的端点回退不会覆盖已有主机名、ECH 或解析错误。
- **[协议提示](../app/README.md#classification-and-protocol-hints)** 与应用归属分开统计。
  TCP 853 仅凭端口可提示疑似 DoT，通用 STUN/TURN 报头也无法指明应用。
  Tailscale 特有的首包特征可单独识别外层服务，不推断隧道内的应用，也不生成选路学习记录。

## 选择适配目标

[OAF 分类对照](RULE_SOURCES_V12.md#两份-oaf-样本的分类差异)中，视频、游戏、生活
三类合计占两份目录净差的 198/255，约 78%。这个比例无法预测实机覆盖率。
先检查未知连接中有多少字节具备可用主机名，再考虑补充产品专用入口。

[十版规则镜像](OAF_COVERAGE_AUDIT.md#flowloom-公开规则)中，v12 在 v11 基础上
为 13 个已有服务补充 33 个精确 TLS/443 主机，v13 又为 6 个视频服务补充 18 个。
这些主机用于直播流、播放调度、弹幕等业务，命中无法单独证明用户正在观看。
v13 相对 v11 增加 51 个主机，相对旧内置 v10 累计增加 177 个。
服务元数据和 66 条 DNS 端点条件保持不变。
v14 在保留这些规则的基础上加入教育网开源镜像站，v15 补充 20 个主机，
v16 新增 2 个主机，镜像入口合计 61 个。
[复现命令](RULE_SOURCES.md#reproduce-v9-through-v18)可用于复核 v9 至 v18。

## 离线实验与可选扩展

[TCP 特征实验](SIGNATURES.md)只在离线测试中匹配从流起点开始的连续前缀，
未接入在线守护进程。前缀末尾受采样长度影响，不能照搬 OAF 的报文负偏移。

[短期 HTTP 诊断](HTTP_DIAGNOSTICS.md)可查看方法、路径深度和已知文件扩展名。
这些信息不参与归属判定。若后续需要主机和路径同时满足，
应单独测试“仅主机命中”和“仅路径命中”两个负例。
短期 DNS 回答关联和代理内层目标也可作为候选线索。
[DNS 诊断](../observer/README.md#dns-visibility)不读取查询名或应答内容。

## 如何灰度验证

1. 按[覆盖报告说明](COVERAGE_REPORT.md)用[离线工具](../tools/coverage_report.py)比较同一批连接，
   区分新增命中、原有归属变化和仍未知的字节。评估真实流量的准确率还需要独立标注。
2. r21 增加[应用目录与游戏下载分流](RULE_SOURCES_V19.md)，可从内置 v19 [热更新到签名版 v20](OPENWRT.md#optional-rule-updates)。
   新增服务或更改服务 ID、名称、分类、学习开关时，
   [目录兼容性检查](../app/flowloomd.c)会拒绝热更新，需先升级带匹配目录的核心包。
3. 小范围试用时确认生效版本，比较相同观察条件下的新连接、内存占用和事件丢失。
   热更新会保留累计流量。若发现误判，可离线恢复内置 v19 并暂停自动更新。
   v15 和 v16 只增加精确 TLS/443 和 HTTP/80 条件，不改变服务目录、分类、学习开关或公共 DNS 端点。
   v17 新增 8 个精确 TCP/443 端点，不参与地址学习。域名覆盖报告无法重放这部分增量。
   v18 增加 [Steam 和其他平台的下载域名](RULE_SOURCES_V18.md)，可按主机名重放。
