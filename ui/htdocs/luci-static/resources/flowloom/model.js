// SPDX-License-Identifier: GPL-2.0-only
// The pure functions in this file run both in the browser and in offline tests.
(function (scope) {
  'use strict';

  // Append optional fields so existing CSV column positions remain stable.
  const fields = ['client', 'dst', 'sport', 'port', 'proto', 'host', 'id', 'name',
    'reason', 'evidence', 'flows', 'up_bytes', 'down_bytes', 'last', 'gap'];
  const reasons = {
    none: '已识别', no_rule: '无匹配规则', no_evidence: '缺少证据', budget: '观察预算已用完',
    truncated: '报文不完整', malformed: '报文格式异常', ech_outer_only: 'ECH 仅外层域名',
    rule_conflict: '规则冲突', overlap_conflict: '重叠数据冲突', unsupported: '暂不支持',
    pending: '待判定', no_endpoint_rule: '无端点规则', missing_fragment: '缺少分片',
    duplicate_ordinal: '分片序号重复', count_only: '仅计数模式', unknown: '未知原因',
    udp_443: 'UDP 443 · 未匹配端点', udp_53: 'UDP 53 · 未匹配端点',
    udp_other: '其他 UDP 端口 · 未匹配端点', tcp_other: 'TCP · 未匹配端点',
    midstream: '从连接中途开始观察或 SYN 携带数据', seq_unverified: '未能确认握手序列',
    http_disabled: '未开启 HTTP 观察', no_syn_ack: '采样期间未见有效 SYN-ACK',
    no_client_data: '未收到客户端握手数据', no_host: '握手或请求缺少主机名'
  };
  const sources = {
    endpoint: '服务端点', tls_sni: 'TLS SNI', tls: 'TLS SNI', http_host: 'HTTP Host',
    http: 'HTTP Host', none: '无证据'
  };
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const reason = value => own(reasons, value) ? reasons[value] : String(value || '未知原因');
  const gapLabel = row => row.gap ? reason(row.gap) : '';
  const evidence = value => own(sources, value) ? sources[value] : String(value || '未知证据');
  const known = row => Number(row.id) > 0;
  const lower = value => String(value == null ? '' : value).toLowerCase();

  function matchRecords(rows, mode, search) {
    const terms = lower(search).trim().split(/\s+/).filter(Boolean);
    return rows.filter(row => {
      if ((mode === 'unknown' && known(row)) || (mode === 'known' && !known(row))) return false;
      const words = [row.client, row.dst, row.host, row.proto, row.port, row.sport, row.id,
        row.name, row.reason, reason(row.reason), row.gap, gapLabel(row), row.evidence, evidence(row.evidence)]
        .map(lower).join(' ');
      return terms.every(term => words.includes(term));
    });
  }

  // Only aggregate rows the engine has attributed to the same service endpoint.
  // The export always retains each original row, including its source port.
  function endpoints(rows) {
    const groups = new Map();
    for (const row of rows) {
      if (!known(row) || row.evidence !== 'endpoint') continue;
      const key = JSON.stringify([row.id, row.dst, row.proto, row.port]);
      if (!groups.has(key)) groups.set(key, { row, flows: 0, count: 0 });
      const group = groups.get(key);
      group.flows += Number(row.flows) || 0;
      group.count++;
    }
    return Array.from(groups.values()).sort((a, b) => b.flows - a.flows);
  }

  // Collapse repeats on the same client only. A missing name cannot inherit
  // a neighbour's SNI, even when two connections use the same destination.
  function repeatedUnknown(rows) {
    const groups = new Map();
    for (const row of rows) {
      if (row.id !== 0 || !row.client || !row.dst || !row.port || !row.proto) continue;
      const key = JSON.stringify([row.client, row.dst, row.proto, row.port,
        row.host || '', row.evidence, row.reason, row.gap || '']);
      if (!groups.has(key)) groups.set(key, { row, count: 0 });
      groups.get(key).count++;
    }
    return Array.from(groups.values()).filter(g => g.count > 1)
      .sort((a, b) => b.count - a.count);
  }

  // dropped is an aggregate of observation failures, including the limits.
  // Older snapshots may lack a component. Leave the remainder unknown.
  function observationLoss(stats, health) {
    if (!stats || !health) return null;
    const values = [stats.dropped, stats.rejected, health.limited, health.table_full];
    if (!values.every(x => Number.isSafeInteger(x) && x >= 0)) return null;
    const other = stats.dropped - stats.rejected - health.limited - health.table_full;
    return other >= 0 ? other : null;
  }

  function csvCell(value) {
    let text = value == null ? '' : String(value);
    // Quoting alone does not stop formula evaluation in spreadsheet programs.
    if (/^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }

  function serialize(rows, type) {
    if (type === 'ndjson') {
      return rows.map(row => {
        const record = {};
        fields.forEach(field => {
          record[field] = row[field] == null ? (field === 'gap' ? '' : null) : row[field];
        });
        return JSON.stringify(record);
      }).join('\n') + '\n';
    }
    return '\ufeff' + [fields.join(','), ...rows.map(row =>
      fields.map(field => csvCell(row[field])).join(','))].join('\r\n') + '\r\n';
  }

  function duration(seconds) {
    if (seconds == null || !Number.isFinite(+seconds) || seconds < 0) return '未知';
    let n = Math.floor(+seconds);
    const result = [];
    for (const [size, unit] of [[86400, '天'], [3600, '小时'], [60, '分钟'], [1, '秒']]) {
      if (n >= size) result.push(Math.floor(n / size) + ' ' + unit);
      n %= size;
      if (result.length === 2) break;
    }
    return result.join(' ') || '0 秒';
  }

  function bytes(value) {
    let n = Number(value), index = 0;
    if (value == null || value === '' || !Number.isFinite(n) || n < 0) return '—';
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'];
    while (n >= 1024 && index < units.length - 1) { n /= 1024; index++; }
    return (index === 0 ? n : n.toFixed(n >= 100 ? 0 : 1)) + ' ' + units[index];
  }

  function integer(value) {
    if (value == null || !/^\d+$/.test(String(value))) return '—';
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  // Interface counters also cover packets without a final decision. An
  // observer restart can reset them independently of the daemon totals.
  function traffic(status, catalog, direction, deviceInfo) {
    const s = status || {}, st = s.stats || {};
    const int = typeof BigInt === 'function' ? BigInt : Number;
    const zero = int(0);
    const read = value => {
      if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
      if (!/^\d{1,20}$/.test(String(value))) return null;
      const n = int(value);
      return int === Number && !Number.isSafeInteger(n) ? null : n;
    };
    const pair = (row, prefix = '') => {
      const up = read(row && row[prefix + 'up_bytes']), down = read(row && row[prefix + 'down_bytes']);
      if (up === null || down === null) return null;
      return { up, down, total: up + down };
    };
    const visible = pair(st);
    const byId = new Map();
    for (const entry of (Array.isArray(catalog && catalog.services) ? catalog.services : [])) {
      if (entry) byId.set(String(entry.id), entry);
    }
    const field = ['down', 'up'].includes(direction) ? direction : 'total';
    const descending = (a, b) => a.value === b.value ? 0 : (a.value > b.value ? -1 : 1);
    const groups = new Map(), apps = [];
    let knownUp = zero, knownDown = zero, complete = Array.isArray(s.services);
    for (const row of (complete ? s.services : [])) {
      const size = row && pair(row);
      if (!size || !known(row)) { complete = false; continue; }
      const entry = byId.get(String(row.id)) || {};
      const category = String(entry.category || '未分类应用');
      if (!groups.has(category)) groups.set(category, { name: category, value: zero });
      groups.get(category).value += size[field];
      apps.push({ ...size, category, value: size[field], name: row.name || entry.name || '#' + row.id,
        id: row.id, flows: row.flows });
      knownUp += size.up;
      knownDown += size.down;
    }
    // The private mapping is valid only for the same daemon run. Without the
    // epoch check a delayed RPC response could attach an old address to a new
    // anonymous client ID.
    const sameEpoch = !!(deviceInfo && s.device_epoch &&
      String(deviceInfo.device_epoch || '') === String(s.device_epoch) &&
      (!deviceInfo.interface || deviceInfo.interface === s.interface));
    const inventory = sameEpoch && Array.isArray(deviceInfo.devices) ? deviceInfo.devices : [];
    const byClient = new Map();
    for (const item of inventory) if (item && item.client) byClient.set(String(item.client), item);
    const validMac = value => {
      if (typeof value !== 'string' ||
          !/^(?:[\da-f]{2}:){5}[\da-f]{2}$/i.test(value)) return false;
      const octets = value.split(':').map(part => parseInt(part, 16));
      // Zero, broadcast and group addresses are not stable client identities.
      return octets.some(Boolean) && !(octets[0] & 1);
    };
    const validAddress = value => {
      if (typeof value !== 'string') return false;
      if (validIPv4(value)) return value !== '0.0.0.0' && +value.split('.')[0] < 224;
      if (!/^[0-9a-f:]{2,39}$/i.test(value) || !value.includes(':') || /^ff/i.test(value)) return false;
      const halves = value.split('::');
      const fields = halves.flatMap(half => half ? half.split(':') : []);
      return (halves.length === 1 ? fields.length === 8 : halves.length === 2 && fields.length < 8) &&
        fields.every(x => /^[0-9a-f]{1,4}$/i.test(x)) && fields.some(x => parseInt(x, 16));
    };
    const deviceGroups = new Map();
    const labels = ['alias', 'hostname', 'kind', 'name', 'brand', 'type', 'brand_source', 'type_source'];
    const linkFields = ['link_kind', 'band', 'iface', 'link_rate_mbps', 'rx_mbps', 'rssi_dbm'];
    for (const row of (Array.isArray(s.devices) ? s.devices : [])) {
      const size = row && pair(row);
      if (!size) continue;
      const info = byClient.get(String(row.client || '')) || {};
      const merged = Object.assign({}, info, row);
      const addresses = [].concat(info.ips, info.ip, row.ips, row.ip).filter(validAddress);
      const mac = validMac(merged.mac) ? merged.mac.toLowerCase() : '';
      const key = mac ? 'mac:' + mac : row.client ? 'client:' + row.client :
        addresses.length ? 'ip:' + addresses[0] : 'row:' + deviceGroups.size;
      const flows = read(row.flows);
      if (!deviceGroups.has(key)) {
        deviceGroups.set(key, { ...merged, ...size, mac, key, value: size[field], flows,
          private_mac: mac ? !!(parseInt(mac, 16) & 2) || [true, 1, '1'].includes(merged.private_mac) : null,
          ips: addresses, clients: row.client ? [row.client] : [] });
      } else {
        const d = deviceGroups.get(key);
        d.up += size.up; d.down += size.down; d.total += size.total; d.value += size[field];
        d.flows = d.flows == null || flows == null ? null : d.flows + flows;
        d.ips.push(...addresses);
        if (row.client && !d.clients.includes(row.client)) d.clients.push(row.client);
        for (const k of labels) if (!d[k] && merged[k]) d[k] = merged[k];
        if ((!d.link_kind || d.link_kind === 'unknown') && ['wired', 'wireless'].includes(merged.link_kind))
          for (const k of linkFields) d[k] = merged[k];
      }
    }
    const devices = Array.from(deviceGroups.values()).map(d => {
      d.ips = Array.from(new Set(d.ips)).sort((a, b) => Number(validIPv4(b)) - Number(validIPv4(a)));
      d.ip = d.ips[0] || '';
      d.name = d.alias || d.hostname || d.name || d.ip || d.client || '未知设备';
      return d;
    }).sort(descending);
    const accounted = pair(st, 'accounted_'), unknown = pair(st, 'unknown_');
    const matched = complete && !!accounted && !!unknown &&
      accounted.up === knownUp + unknown.up && accounted.down === knownDown + unknown.down;
    const countOnly = s.mode === 'count';
    const categories = countOnly ? [] : Array.from(groups.values()).filter(x => x.value > zero).sort(descending);
    if (matched && !countOnly && unknown[field] > zero) categories.push({ name: '未识别', value: unknown[field], unknown: true });
    const total = categories.reduce((sum, x) => sum + x.value, zero);
    return {
      visible, matched, countOnly, total, accounted, categories,
      unknown: matched && !countOnly ? unknown.total : null,
      unknownBytes: matched && !countOnly ? unknown : null,
      coverage: matched && !countOnly && accounted.total > zero ? Number(knownUp + knownDown) / Number(accounted.total) : null,
      apps: apps.sort(descending), devices, deviceEpochMatched: sameEpoch
    };
  }
  function rates(status) {
    if (!status || status.online !== true || !Array.isArray(status.rates) || Number(status.age) > 5) return [];
    const rows = status.rates.slice(-60);
    if (!rows.length || !rows[rows.length - 1] || rows[rows.length - 1][0] !== 0) return [];
    let age = Infinity;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 3 ||
          !row.every(v => Number.isFinite(v) && v >= 0 && v <= 4e19) || row[0] >= age) return [];
      age = row[0];
    }
    return rows.filter(row => row[0] <= 60000);
  }

  function validIPv4(value) {
    const parts = value.split('.');
    return parts.length === 4 && parts.every(part => /^(0|[1-9]\d{0,2})$/.test(part) && +part <= 255);
  }

  function validPrefix(value) {
    const parts = value.split('/');
    return parts.length === 2 && validIPv4(parts[0]) &&
      /^(0|[1-9]\d?)$/.test(parts[1]) && +parts[1] <= 32;
  }

  // The builder intentionally covers a small, explicit IPv4 topology.
  // The policy compiler remains authoritative for validation and previews.
  function buildPolicy(form) {
    function token(field, title, valid) {
      const raw = String(form[field] == null ? '' : form[field]);
      if (/[\x00-\x1f\x7f]/.test(raw)) throw new Error('请检查' + title);
      const value = raw.trim();
      if (!value || /\s/.test(value) || !valid(value)) throw new Error('请检查' + title);
      return value;
    }
    const oneOf = values => value => values.includes(value);
    const identifier = value => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,14}$/.test(value);
    const weight = value => /^[1-9]\d{0,3}$/.test(value) && +value <= 1000;
    const prefixOrAll = value => value === '*' || validPrefix(value);
    const group = oneOf(['dual', 'backup']);
    const lan = token('lan', ' LAN 接口', identifier);
    const prefix = token('prefix', ' LAN 源前缀', validPrefix);
    const lines = ['lan ' + lan + ' ' + prefix, 'reserves 24 1000 11000'];
    const interfaces = new Set([lan]);
    const weights = [];
    for (let i = 1; i <= 2; i++) {
      const key = 'wan' + i;
      const label = ' WAN ' + i + ' ';
      const device = token(key + 'dev', label + '接口', identifier);
      if (interfaces.has(device)) throw new Error('LAN 和两个 WAN 需要使用不同接口');
      interfaces.add(device);
      const gateway = token(key + 'gw', label + '网关', value => value === '-' || validIPv4(value));
      const local = token(key + 'local', label + '本机地址', validIPv4);
      if (gateway === local) throw new Error(label + '网关和本机地址不能相同');
      // Keep the original form key and WAN field order for existing callers.
      const routePrefix = token(key + 'source', label + '附加目标网段', validPrefix);
      weights.push(token(key + 'weight', label + '权重', weight));
      lines.push(['wan', i, 'line' + i, device, gateway, local, routePrefix, '100', weights[i - 1]].join(' '));
    }
    const select = token('select', '分配方式', oneOf(['random']));
    // A block group drops traffic even when its members are healthy.
    if (form.failure && form.failure !== 'main') throw new Error('不支持此线路失效动作');
    lines.push('group dual balanced ' + select +
      ' 1:10:' + weights[0] + ' 2:10:' + weights[1]);
    lines.push('group backup main random 1:10:1 2:20:1');

    for (const option of ['rule', 'service', 'fallback']) {
      if (form[option] != null && typeof form[option] !== 'boolean') throw new Error('请检查规则开关');
    }
    function condition(kind) {
      if (!form[kind]) return;
      const src = token(kind + 'src', '源地址前缀', prefixOrAll);
      const dst = token(kind + 'dst', '目标地址前缀', prefixOrAll);
      const proto = token(kind + 'proto', '传输协议', oneOf(['tcp', 'udp', '*']));
      const port = token(kind + 'port', '目标端口',
        value => value === '*' || (/^[1-9]\d{0,4}$/.test(value) && +value <= 65535));
      if (proto === '*' && port !== '*') throw new Error('指定端口时请选择 TCP 或 UDP');
      lines.push([kind, 4, src, dst, proto, port, token(kind + 'group', '线路组', group)].join(' '));
    }
    condition('rule');
    if (form.service) {
      const id = token('serviceid', '服务编号', value => /^[1-9]\d{0,9}$/.test(value) && +value <= 4294967295);
      lines.push('service ' + id + ' ' + token('servicegroup', '应用线路组', group));
    }
    condition('fallback');
    lines.push('default ' + token('defaultgroup', '默认线路组', group));
    return lines.join('\n') + '\n';
  }

  function policyInfo(text) {
    const result = { groups: [], services: [], fallback: [], rules: [], defaultGroup: '' };
    String(text || '').split(/\r?\n/).forEach(line => {
      const [kind, ...args] = line.replace(/#.*/, '').trim().split(/\s+/);
      if (kind === 'group') {
        const [name, mode, select, ...members] = args;
        result.groups.push({ name, mode, select, members: members.map(member => {
          const [id, metric, weight] = member.split(':');
          return { id, metric, weight };
        }) });
      } else if (kind === 'default') result.defaultGroup = args[0];
      else if (kind === 'service') result.services.push(args);
      else if (kind === 'fallback') result.fallback.push(args);
      else if (kind === 'rule') result.rules.push(args);
    });
    return result;
  }

  const model = { fields, known, reason, gapLabel, evidence, matchRecords, endpoints, serialize, duration,
    bytes, integer, buildPolicy, policyInfo, observationLoss, repeatedUnknown, traffic, rates };
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  else scope.FlowLoomModel = model;
})(typeof window === 'undefined' ? null : window);



