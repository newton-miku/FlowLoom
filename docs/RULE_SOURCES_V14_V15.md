# 教育网镜像站主机核对表

v14 保留 v13 全部条件。对清华与中科大原有的四个 HTTPS 入口补上 HTTP，
另外收录 35 个镜像入口。v15 为这三个服务增加 20 个主机，合计 59 个，
每个都有一条精确的 TCP 443 TLS SNI 条件和一条 TCP 80 HTTP Host 条件。
[v16 来源表](RULE_SOURCES_V16.md)列出另外两个入口及核验边界。

| 服务 ID | 服务 | v14 主机数 | v15 主机数 |
| ---: | --- | ---: | ---: |
| 1131 | 清华大学开源软件镜像站 | 3 | 6 |
| 1132 | 中科大开源软件镜像站 | 1 | 7 |
| 2100 | 教育网开源镜像站 | 35 | 46 |

## 匹配边界

- 只核对完整主机名。普通校园网站、镜像站未列出的子域、看似相近的名称和任意
  `mirrors.*.edu.cn` 均不自动命中。所有三个服务均关闭地址学习。
- HTTPS 依赖当前连接可见的 TLS SNI。明文 HTTP 依赖开启 HTTP 采样且看到 Host。
  只有目标 IP、UDP/443 或未见握手时，域名规则无法推断镜像归属。
- 命中说明连接访问了该入口。页面浏览、帮助文档、重定向和实际下载都可能命中。
  镜像目录证明主机用途，不能保证每一条线路当前可达或每个端口都对公网开放。
- 清华和中科大保留独立应用 ID。其他镜像入口共用 2100，保留明细时可按域名区分。
  已在[中科大官方帮助](https://github.com/ustclug/mirrorhelp/blob/d68f34b316ba3e74a475692067fda6e72bbd0bf8/docs/dockerhub.md)
  标注停服的容器缓存，以及独立的 rsync 主机，均未加入 HTTP 或 HTTPS 条件。

## 逐项来源

下表的版本表示首次同时具备两种条件。清华与中科大主站的原 TLS 条件始于 v8，
清华 IPv4 和 IPv6 的原 TLS 条件始于 v9。镜像目录取自
[MirrorZ 站点配置](https://github.com/mirrorz-org/mirrorz-config/tree/6ddb3b783161cd5a645713993670f02e261965f0/sites)。
兰州大学另一个入口由其镜像主页直接核实。

| 版本 | 服务 | 完整主机名 | TLS 规则 ID | HTTP 规则 ID | 核对来源 |
| --- | ---: | --- | ---: | ---: | --- |
| v14 | 1131 | `mirrors.tuna.tsinghua.edu.cn` | 113101 | 180001 | [TUNA 配置](https://github.com/tuna/mirror-web/blob/ea97669a23d74980dd576fff4dcd459689a8ab6e/_config.yml) |
| v14 | 1131 | `mirrors4.tuna.tsinghua.edu.cn` | 150245 | 180002 | [TUNA 配置](https://github.com/tuna/mirror-web/blob/ea97669a23d74980dd576fff4dcd459689a8ab6e/_config.yml) |
| v14 | 1131 | `mirrors6.tuna.tsinghua.edu.cn` | 150246 | 180003 | [TUNA 配置](https://github.com/tuna/mirror-web/blob/ea97669a23d74980dd576fff4dcd459689a8ab6e/_config.yml) |
| v14 | 1132 | `mirrors.ustc.edu.cn` | 113201 | 180004 | [USTC 线路列表](https://github.com/ustclug/mirrors-index/blob/5d6b2c8cadeeab8cebc43cf4e5e14be4a2479495/frontend/index-components.tsx) |
| v14 | 2100 | `ftp.sjtu.edu.cn` | 180005 | 180006 | [sites/sjtu-ftp/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/sjtu-ftp/config.json) |
| v14 | 2100 | `mirror.bjtu.edu.cn` | 180007 | 180008 | [sites/bjtu/bjtu.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/bjtu/bjtu.js) |
| v14 | 2100 | `mirror.lzu.edu.cn` | 180009 | 180010 | [sites/lzu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/lzu/config.json) |
| v14 | 2100 | `mirror.neu.edu.cn` | 180011 | 180012 | [sites/neu/neu.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/neu/neu.js) |
| v14 | 2100 | `mirror.nju.edu.cn` | 180013 | 180014 | [sites/nju/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/nju/config.json) |
| v14 | 2100 | `mirror.nyist.edu.cn` | 180015 | 180016 | [sites/nyist/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/nyist/config.json) |
| v14 | 2100 | `mirror.sjtu.edu.cn` | 180017 | 180018 | [sites/siyuan/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/siyuan/config.json) |
| v14 | 2100 | `mirror.sysu.edu.cn` | 180019 | 180020 | [sites/sysu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/sysu/config.json) |
| v14 | 2100 | `mirrors.bfsu.edu.cn` | 180021 | 180022 | [sites/bfsu/bfsu.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/bfsu/bfsu.js) |
| v14 | 2100 | `mirrors.bupt.edu.cn` | 180023 | 180024 | [sites/bupt/bupt.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/bupt/bupt.js) |
| v14 | 2100 | `mirrors.cernet.edu.cn` | 180025 | 180026 | [config/mirrors.cernet.edu.cn.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/config/mirrors.cernet.edu.cn.json) |
| v14 | 2100 | `mirrors.cqu.edu.cn` | 180027 | 180028 | [sites/cqu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/cqu/config.json) |
| v14 | 2100 | `mirrors.cqupt.edu.cn` | 180029 | 180030 | [sites/cqupt/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/cqupt/config.json) |
| v14 | 2100 | `mirrors.ha.edu.cn` | 180031 | 180032 | [sites/ha/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/ha/config.json) |
| v14 | 2100 | `mirrors.hit.edu.cn` | 180033 | 180034 | [sites/hit/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/hit/config.json) |
| v14 | 2100 | `mirrors.hust.edu.cn` | 180035 | 180036 | [sites/hust/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/hust/config.json) |
| v14 | 2100 | `mirrors.jcut.edu.cn` | 180037 | 180038 | [sites/jcut/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/jcut/config.json) |
| v14 | 2100 | `mirrors.jlu.edu.cn` | 180039 | 180040 | [sites/jlu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/jlu/config.json) |
| v14 | 2100 | `mirrors.lzu.edu.cn` | 180041 | 180042 | [兰大镜像站](https://mirrors.lzu.edu.cn/) |
| v14 | 2100 | `mirrors.neusoft.edu.cn` | 180043 | 180044 | [sites/neusoft/neusoft.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/neusoft/neusoft.js) |
| v14 | 2100 | `mirrors.njtech.edu.cn` | 180045 | 180046 | [sites/njtech/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/njtech/config.json) |
| v14 | 2100 | `mirrors.nju.edu.cn` | 180047 | 180048 | [sites/nju/nju.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/nju/nju.js) |
| v14 | 2100 | `mirrors.njupt.edu.cn` | 180049 | 180050 | [sites/njupt/njupt.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/njupt/njupt.js) |
| v14 | 2100 | `mirrors.nwafu.edu.cn` | 180051 | 180052 | [sites/nwafu/nwafu.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/nwafu/nwafu.js) |
| v14 | 2100 | `mirrors.pku.edu.cn` | 180053 | 180054 | [sites/pku/pku.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/pku/pku.js) |
| v14 | 2100 | `mirrors.qlu.edu.cn` | 180055 | 180056 | [sites/qlut/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/qlut/config.json) |
| v14 | 2100 | `mirrors.sau.edu.cn` | 180057 | 180058 | [sites/sau/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/sau/config.json) |
| v14 | 2100 | `mirrors.sdu.edu.cn` | 180059 | 180060 | [sites/sdu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/sdu/config.json) |
| v14 | 2100 | `mirrors.shanghaitech.edu.cn` | 180061 | 180062 | [sites/geekpie/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/geekpie/config.json) |
| v14 | 2100 | `mirrors.sjtug.sjtu.edu.cn` | 180063 | 180064 | [sites/zhiyuan/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/zhiyuan/config.json) |
| v14 | 2100 | `mirrors.sustech.edu.cn` | 180065 | 180066 | [sites/sustech/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/sustech/config.json) |
| v14 | 2100 | `mirrors.wsyu.edu.cn` | 180067 | 180068 | [sites/wsyu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/wsyu/config.json) |
| v14 | 2100 | `mirrors.xjtu.edu.cn` | 180069 | 180070 | [sites/xjtu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/xjtu/config.json) |
| v14 | 2100 | `mirrors.ynu.edu.cn` | 180071 | 180072 | [sites/ynu/ynuosa.js](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/ynu/ynuosa.js) |
| v14 | 2100 | `mirrors.zju.edu.cn` | 180073 | 180074 | [sites/zju/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/zju/config.json) |
| v15 | 1131 | `aosp.tuna.tsinghua.edu.cn` | 190001 | 190002 | [TUNA 配置](https://github.com/tuna/mirror-web/blob/ea97669a23d74980dd576fff4dcd459689a8ab6e/_config.yml) |
| v15 | 1131 | `arch-archive.tuna.tsinghua.edu.cn` | 190003 | 190004 | [TUNA 配置](https://github.com/tuna/mirror-web/blob/ea97669a23d74980dd576fff4dcd459689a8ab6e/_config.yml) |
| v15 | 1131 | `pypi.tuna.tsinghua.edu.cn` | 190005 | 190006 | [TUNA 配置](https://github.com/tuna/mirror-web/blob/ea97669a23d74980dd576fff4dcd459689a8ab6e/_config.yml) |
| v15 | 1132 | `cernet.mirrors.ustc.edu.cn` | 190007 | 190008 | [USTC 线路列表](https://github.com/ustclug/mirrors-index/blob/5d6b2c8cadeeab8cebc43cf4e5e14be4a2479495/frontend/index-components.tsx) |
| v15 | 1132 | `chinanet.mirrors.ustc.edu.cn` | 190009 | 190010 | [USTC 线路列表](https://github.com/ustclug/mirrors-index/blob/5d6b2c8cadeeab8cebc43cf4e5e14be4a2479495/frontend/index-components.tsx) |
| v15 | 1132 | `cmcc.mirrors.ustc.edu.cn` | 190011 | 190012 | [USTC 线路列表](https://github.com/ustclug/mirrors-index/blob/5d6b2c8cadeeab8cebc43cf4e5e14be4a2479495/frontend/index-components.tsx) |
| v15 | 1132 | `ipv4.mirrors.ustc.edu.cn` | 190013 | 190014 | [USTC 线路列表](https://github.com/ustclug/mirrors-index/blob/5d6b2c8cadeeab8cebc43cf4e5e14be4a2479495/frontend/index-components.tsx) |
| v15 | 1132 | `ipv6.mirrors.ustc.edu.cn` | 190015 | 190016 | [USTC 线路列表](https://github.com/ustclug/mirrors-index/blob/5d6b2c8cadeeab8cebc43cf4e5e14be4a2479495/frontend/index-components.tsx) |
| v15 | 1132 | `unicom.mirrors.ustc.edu.cn` | 190017 | 190018 | [USTC 线路列表](https://github.com/ustclug/mirrors-index/blob/5d6b2c8cadeeab8cebc43cf4e5e14be4a2479495/frontend/index-components.tsx) |
| v15 | 2100 | `help.mirrors.cernet.edu.cn` | 190019 | 190020 | [config/mirrors.cernet.edu.cn.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/config/mirrors.cernet.edu.cn.json) |
| v15 | 2100 | `mirror4.nyist.edu.cn` | 190021 | 190022 | [sites/nyist/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/nyist/config.json) |
| v15 | 2100 | `mirror6.nyist.edu.cn` | 190023 | 190024 | [sites/nyist/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/nyist/config.json) |
| v15 | 2100 | `mirrors4.bfsu.edu.cn` | 190025 | 190026 | [sites/bfsu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/bfsu/config.json) |
| v15 | 2100 | `mirrors4.ha.edu.cn` | 190027 | 190028 | [sites/ha/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/ha/config.json) |
| v15 | 2100 | `mirrors4.hit.edu.cn` | 190029 | 190030 | [sites/hit/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/hit/config.json) |
| v15 | 2100 | `mirrors4.sau.edu.cn` | 190031 | 190032 | [sites/sau/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/sau/config.json) |
| v15 | 2100 | `mirrors6.bfsu.edu.cn` | 190033 | 190034 | [sites/bfsu/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/bfsu/config.json) |
| v15 | 2100 | `mirrors6.ha.edu.cn` | 190035 | 190036 | [sites/ha/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/ha/config.json) |
| v15 | 2100 | `mirrors6.hit.edu.cn` | 190037 | 190038 | [sites/hit/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/hit/config.json) |
| v15 | 2100 | `mirrors6.sau.edu.cn` | 190039 | 190040 | [sites/sau/config.json](https://github.com/mirrorz-org/mirrorz-config/blob/6ddb3b783161cd5a645713993670f02e261965f0/sites/sau/config.json) |
