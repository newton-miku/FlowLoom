// SPDX-License-Identifier: GPL-2.0-only
// The pure functions in this file run both in the browser and in offline tests.
(function (scope) {
  'use strict';

  // Append optional fields so existing CSV column positions remain stable.
  const fields = ['client', 'dst', 'sport', 'port', 'proto', 'host', 'id', 'name',
    'reason', 'evidence', 'flows', 'up_bytes', 'down_bytes', 'last', 'gap',
    'protocol', 'protocol_confidence'];
  const reasons = {
    none: '已识别', no_rule: '无匹配规则', no_evidence: '缺少证据', budget: '观察预算已用完',
    truncated: '报文不完整', malformed: '报文格式异常', ech_outer_only: 'ECH 仅外层域名',
    rule_conflict: '规则冲突', overlap_conflict: '重叠数据冲突', unsupported: '暂不支持',
    pending: '待判定', no_endpoint_rule: '无端点规则', missing_fragment: '缺少分片',
    duplicate_ordinal: '分片序号重复', count_only: '仅计数模式', unknown: '未知原因',
    udp_443: 'UDP 443 · 未匹配端点', udp_53: 'UDP 53 · 未匹配端点',
    udp_other: '其他 UDP 端口 · 未匹配端点', tcp_other: 'TCP · 未匹配端点',
    stun_binding: 'STUN Binding 请求', turn_control: 'TURN 控制请求',
    midstream: '从连接中途开始观察或 SYN 携带数据', seq_unverified: '未能确认握手序列',
    http_disabled: '未开启 HTTP 观察', no_syn_ack: '采样期间未见有效 SYN-ACK',
    no_client_data: '未收到客户端握手数据', no_host: '握手或请求缺少主机名'
  };
  const sources = {
    endpoint: '服务端点', tls_sni: 'TLS SNI', tls: 'TLS SNI', http_host: 'HTTP Host',
    http: 'HTTP Host', stun_software: 'STUN 软件标识', disco_magic: 'Disco 报文标识', none: '无证据'
  };
  const protocols = {
    stun_binding: 'STUN Binding 请求', turn_control: 'TURN 控制请求', dns: '疑似 DNS',
    quic: '疑似 QUIC', dot: '疑似 DoT', udp_41641: 'UDP/41641 提示',
    ssdp: 'SSDP 发现', syncthing_discovery: 'Syncthing 本地发现', tailscale_disco: 'Tailscale 发现'
  };
  const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const reason = value => own(reasons, value) ? reasons[value] : String(value || '未知原因');
  const gapLabel = row => row.gap ? reason(row.gap) : '';
  const evidence = value => own(sources, value) ? sources[value] : String(value || '未知证据');
  const known = row => Number(row.id) > 0;
  const lower = value => String(value == null ? '' : value).toLowerCase();

  // Protocol hints never change the service ID or application evidence.
  // Keep search terms in sync with app/records_page.h.
  function protocolLabel(row) {
    if (row.reason === 'count_only') return '';
    // An explicit empty value suppresses the legacy port-only fallback.
    if (own(row, 'protocol')) {
      if (!row.protocol) return '';
      return own(protocols, row.protocol) ? protocols[row.protocol] : String(row.protocol);
    }
    if (row.id !== 0 && row.id !== '0') return '';
    if (row.gap === 'stun_binding' || row.gap === 'turn_control') return gapLabel(row);
    if (row.proto === 'udp' && Number(row.port) === 3478) return '疑似 STUN/TURN';
    if (row.proto === 'tcp' && Number(row.port) === 853) return '疑似 DoT';
    return '';
  }

  function matchRecords(rows, mode, search) {
    const terms = lower(search).trim().split(/\s+/).filter(Boolean);
    return rows.filter(row => {
      if ((mode === 'unknown' && known(row)) || (mode === 'known' && !known(row))) return false;
      const words = [row.client, row.dst, row.host, row.proto, row.port, row.sport, row.id,
        row.name, row.reason, reason(row.reason), row.gap, gapLabel(row), row.evidence, evidence(row.evidence),
        row.protocol, row.protocol_confidence, protocolLabel(row)]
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
      const key = JSON.stringify([row.client, row.ifindex, row.dst, row.proto, row.port,
        row.host || '', row.evidence, row.reason, row.gap || '', row.protocol || '', row.protocol_confidence || '']);
      if (!groups.has(key)) groups.set(key, { row, count: 0 });
      groups.get(key).count++;
    }
    return Array.from(groups.values()).filter(g => g.count > 1)
      .sort((a, b) => b.count - a.count);
  }

  // Canonical address keys also make two spellings of one IPv6 address
  // collide in the ownership index. Anonymous client IDs never qualify.
  function addressKey(ip) {
    if (typeof ip !== 'string' || !ip || ip.length > 39) return '';
    if (validIPv4(ip)) return ip !== '0.0.0.0' && +ip.split('.')[0] < 224 ? ip : '';
    if (!/^[0-9a-f:]+$/i.test(ip) || !ip.includes(':') || /^ff[0-9a-f]{2}:/i.test(ip)) return '';
    const halves = ip.split('::').map(half => half ? half.split(':') : []);
    const fields = halves.flat();
    if (!(halves.length === 1 ? fields.length === 8 : halves.length === 2 && fields.length < 8) ||
        !fields.every(x => /^[0-9a-f]{1,4}$/i.test(x)) || !fields.some(x => parseInt(x, 16))) return '';
    if (halves.length === 2) fields.splice(halves[0].length, 0, ...Array(8 - fields.length).fill('0'));
    return fields.map(x => parseInt(x, 16).toString(16)).join(':');
  }

  // A link-local IPv6 address, or the same private subnet, can appear on
  // several interfaces. Never downgrade a malformed scope to a bare IP.
  function scopedKey(value, index) {
    if (!value) return '';
    if (index == null) return String(value);
    return Number.isSafeInteger(index) && index > 0 && index <= 0xffffffff ? value + '@' + index : '';
  }

  // Only a per-counter address from the current private snapshot can link
  // records to a device. Never assign a reused address to either claimant.
  function deviceAddresses(traffic, key, inventory) {
    const addresses = new Set(), conflicts = new Set();
    if (!traffic || !traffic.deviceEpochMatched || !key || !Array.isArray(inventory && inventory.devices))
      return { addresses, conflicts };
    const device = traffic.devices.find(x => x.key === key);
    if (!device) return { addresses, conflicts };
    const clients = new Map(), owners = new Map();
    for (const item of inventory.devices) {
      if (!item || !item.client) continue;
      const client = scopedKey(item.client, item.ifindex), ip = scopedKey(addressKey(item.ip), item.ifindex);
      if (!client || (!item.ifindex && String(inventory.interface || '').includes(','))) continue;
      clients.set(client, clients.has(client) ? '' : ip);
      if (!ip) continue;
      if (owners.has(ip) && owners.get(ip) !== client) conflicts.add(ip);
      owners.set(ip, client);
    }
    const ambiguous = new Set();
    for (const row of device.addressRows) {
      const ip = scopedKey(addressKey(row.ip), row.ifindex);
      if (!ip || clients.get(scopedKey(row.client, row.ifindex)) !== ip) continue;
      if (conflicts.has(ip)) ambiguous.add(ip);
      else addresses.add(ip);
    }
    return { addresses, conflicts: ambiguous };
  }

  const detailSizes = Object.freeze([256, 512, 1024, 2048, 4096, 8192, 16384]);
  const detailChoice = value => value === 'auto' ||
    typeof value === 'string' && detailSizes.some(size => String(size) === value);

  // The daemon decides how much RAM to reserve. The form may offer a saved
  // preference above today's limit, but must not add a new one above it.
  function detailBudget(settings, status, value) {
    const info = settings.l0;
    const supported = detailChoice(settings.detail_rows) && !!info &&
      detailSizes.includes(info.recommended) && detailSizes.includes(info.max) &&
      info.recommended <= info.max && Number.isSafeInteger(info.row_bytes) && info.row_bytes > 0;
    const recommended = supported ? info.recommended : 256, max = supported ? info.max : 256;
    const selected = !supported || value === 'auto' ? recommended : Number(value);
    const allowed = supported ? detailChoice(value) && (value === settings.detail_rows || selected <= max) :
      value === settings.detail_rows;
    const actual = detailSizes.includes(status.detail_capacity) ? status.detail_capacity :
      supported || status.detail_paging ? null : 256;
    const memory = supported && Number.isSafeInteger(info.total_kib) && info.total_kib > 0 &&
      Number.isSafeInteger(info.available_kib) && info.available_kib >= 0 && info.available_kib <= info.total_kib;
    const budget = supported && detailChoice(value) ? selected * info.row_bytes : null;
    const views = supported && Number.isSafeInteger(info.browse_views) &&
      info.browse_views > 0 && info.browse_views <= 8 ? info.browse_views : 0;
    return { supported, recommended, max, actual, allowed, selected, budget,
      browse: views && budget ? views * budget : null,
      available: memory ? info.available_kib * 1024 : null, total: memory ? info.total_kib * 1024 : null };
  }

  function categoryIds(c, catalog) {
    const entries = Array.isArray(catalog && catalog.services) ? catalog.services : [];
    const categories = new Set(c.categories || [c.category]);
    return new Set(entries.filter(item => item && known(item) &&
      categories.has(item.category || '未分类应用')).map(item => String(item.id)));
  }

  // RPC filters have to run before pagination. An empty ID/address list
  // means "all" on the wire, so never submit an empty scoped selection.
  function pageFilters(mode, search, context, catalog) {
    const c = context || {};
    let scope = mode, ids = '', clients = '';
    if (c.type === 'device') {
      clients = Array.from(c.addresses || []).sort().join(',');
      if (!clients || clients.length > 6144) throw Error('设备地址列表不可用');
    } else if (c.type === 'unknown') scope = 'unknown';
    else if (context) {
      scope = 'known';
      ids = c.type === 'service' ? String(c.id) : Array.from(categoryIds(c, catalog)).sort().join(',');
      if (!/^[1-9]\d*(,[1-9]\d*)*$/.test(ids) || ids.length > 4096) throw Error('应用编号列表不可用');
    }
    const query = String(search || '').trim().replace(/\s+/g, ' ');
    let octets = 0;
    for (const char of query) {
      const code = char.codePointAt(0);
      octets += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
      if (octets > 256) break;
    }
    if (/[\x00-\x1f\x7f]/.test(query) || octets > 256)
      throw Error('关键词需在 256 字节以内，且不含控制字符。');
    return [scope, ids, clients, query];
  }

  function detailRows(rows, context, catalog) {
    const list = Array.isArray(rows) ? rows : [], c = context || {};
    if (c.type === 'device')
      return list.filter(row => row && c.addresses &&
        c.addresses.has(scopedKey(addressKey(row.client), row.ifindex)));
    if (c.type === 'service')
      return list.filter(row => row && known(row) && String(row.id) === String(c.id));
    if (c.type === 'category' || c.type === 'other') {
      const ids = categoryIds(c, catalog);
      return list.filter(row => row && known(row) && ids.has(String(row.id)));
    }
    if (c.type === 'unknown') return list.filter(row => row && (row.id === 0 || row.id === '0'));
    return [];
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
    const columns = fields.slice();
    if (rows.some(row => row.ifindex != null)) columns.splice(columns.indexOf('protocol'), 0, 'ifindex');
    if (type === 'ndjson') {
      return rows.map(row => {
        const record = {};
        columns.forEach(field => {
          record[field] = row[field] == null ? (field === 'gap' ? '' : null) : row[field];
        });
        return JSON.stringify(record);
      }).join('\n') + '\n';
    }
    return '\ufeff' + [columns.join(','), ...rows.map(row =>
      columns.map(field => csvCell(row[field])).join(','))].join('\r\n') + '\r\n';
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

  const int = typeof BigInt === 'function' ? BigInt : Number;
  function read(value) {
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) return null;
    if (!/^\d{1,20}$/.test(String(value))) return null;
    const n = int(value);
    return int === Number && !Number.isSafeInteger(n) ? null : n;
  }
  function bytePair(row, prefix = '') {
    const up = read(row && row[prefix + 'up_bytes']), down = read(row && row[prefix + 'down_bytes']);
    if (up === null || down === null) return null;
    if (int === Number && !Number.isSafeInteger(up + down)) return null;
    return { up, down, total: up + down };
  }

  // Hours are global and independent of the current search and L0 capacity.
  // Missing buckets have no samples. Never infer a continuous recording span.
  function hourSummary(hours) {
    if (!Array.isArray(hours) || hours.length > 168) return null;
    const totals = Array(6).fill(int(0)), series = [];
    let first;
    for (const row of hours) {
      if (!Array.isArray(row) || row.length !== 7 || !Number.isSafeInteger(row[0]) ||
          row[0] <= 0 || row[0] % 3600 || row[0] > 8640000000000 ||
          (series.length && (row[0] >= series[series.length - 1].time || first - row[0] >= 168 * 3600)))
        return null;
      if (!series.length) first = row[0];
      const values = row.slice(1).map(read);
      if (values.includes(null)) return null;
      for (let i = 0; i < values.length; ++i) {
        totals[i] += values[i];
        if (int === Number && !Number.isSafeInteger(totals[i])) return null;
      }
      series.push({ time: row[0], known: values[2] + values[3], unknown: values[4] + values[5] });
    }
    return { totals, series };
  }

  // Interface counters also cover packets without a final decision. An
  // observer restart can reset them independently of the daemon totals.
  function traffic(status, catalog, direction, deviceInfo) {
    const s = status || {}, st = s.stats || {};
    const zero = int(0);
    const pair = bytePair;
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
    for (const item of inventory) {
      const key = item && scopedKey(item.client, item.ifindex);
      if (key && (item.ifindex || !String(s.interface || '').includes(',')))
        byClient.set(key, byClient.has(key) ? null : item);
    }
    const validMac = value => {
      if (typeof value !== 'string' ||
          !/^(?:[\da-f]{2}:){5}[\da-f]{2}$/i.test(value)) return false;
      const octets = value.split(':').map(part => parseInt(part, 16));
      // Zero, broadcast and group addresses are not stable client identities.
      return octets.some(Boolean) && !(octets[0] & 1);
    };
    const validAddress = value => !!addressKey(value);
    const deviceGroups = new Map();
    const labels = ['alias', 'hostname', 'kind', 'name', 'brand', 'type', 'brand_source', 'type_source'];
    const linkFields = ['link_kind', 'band', 'iface', 'link_rate_mbps', 'rx_mbps', 'rssi_dbm'];
    for (const row of (Array.isArray(s.devices) ? s.devices : [])) {
      const size = row && pair(row);
      if (!size) continue;
      const info = byClient.get(scopedKey(row.client, row.ifindex)) || {};
      const merged = Object.assign({}, info, row);
      const ifindex = row.ifindex;
      const observer = merged.observer || (sameEpoch && deviceInfo.interfaces && deviceInfo.interfaces[ifindex]) ||
        (ifindex ? '#' + ifindex : '');
      const addresses = Array.from(new Set([].concat(info.ips, info.ip, row.ips, row.ip).filter(validAddress)));
      // ip identifies this counter. ips can include other addresses of the
      // same device, so never split or duplicate this tally across that list.
      const direct = row.ip || info.ip;
      const conflict = row.ip && info.ip && row.ip !== info.ip;
      const ip = direct ? (!conflict && addresses.includes(direct) ? direct : '') :
        (addresses.length === 1 ? addresses[0] : '');
      const family = ip ? (ip.includes(':') ? 'IPv6' : 'IPv4') : '';
      const kind = family === 'IPv6' ? ipv6Kind(ip) : family;
      const mac = validMac(merged.mac) ? merged.mac.toLowerCase() : '';
      const key = scopedKey(mac ? 'mac:' + mac : row.client ? 'client:' + row.client :
        addresses.length ? 'ip:' + addresses[0] : 'row:' + deviceGroups.size, ifindex) || 'row:' + deviceGroups.size;
      const flows = read(row.flows);
      const addressRow = { client: row.client || '', ip, kind, family, ...size, flows };
      if (ifindex != null) addressRow.ifindex = ifindex;
      if (observer) addressRow.observer = observer;
      if (!deviceGroups.has(key)) {
        deviceGroups.set(key, { ...merged, ...size, mac, key, value: size[field], flows,
          private_mac: mac ? !!(parseInt(mac, 16) & 2) || [true, 1, '1'].includes(merged.private_mac) : null,
          ips: addresses, clients: row.client ? [row.client] : [], addressRows: [addressRow] });
        if (observer) deviceGroups.get(key).observer = observer;
      } else {
        const d = deviceGroups.get(key);
        d.up += size.up; d.down += size.down; d.total += size.total; d.value += size[field];
        d.flows = d.flows == null || flows == null ? null : d.flows + flows;
        d.addressRows.push(addressRow);
        d.ips.push(...addresses);
        if (row.client && !d.clients.includes(row.client)) d.clients.push(row.client);
        for (const k of labels) if (!d[k] && merged[k]) d[k] = merged[k];
        if ((!d.link_kind || d.link_kind === 'unknown') && ['wired', 'wireless'].includes(merged.link_kind))
          for (const k of linkFields) d[k] = merged[k];
      }
    }
    const devices = Array.from(deviceGroups.values()).map(d => {
      d.addressRows.sort((a, b) => addressKinds.indexOf(a.kind) - addressKinds.indexOf(b.kind));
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

  // Prefix labels only. Do not infer WAN reachability or probe the client.
  const addressKinds = ['IPv4', 'IPv6 公网', 'IPv6 内网', 'IPv6 链路本地', 'IPv6', ''];
  function ipv6Kind(ip) {
    const [first, second] = ip.split(':', 2).map(part => parseInt(part || '0', 16));
    if ((first & 0xfe00) === 0xfc00) return 'IPv6 内网';
    if ((first & 0xffc0) === 0xfe80) return 'IPv6 链路本地';
    // Keep protocol assignments, 6to4 and documentation ranges generic.
    if ((first & 0xe000) !== 0x2000 || (first === 0x2001 && (second < 0x200 || second === 0xdb8)) ||
        first === 0x2002 || (first === 0x3fff && second < 0x1000)) return 'IPv6';
    return 'IPv6 公网';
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

  const model = { fields, known, reason, gapLabel, protocolLabel, evidence, matchRecords, endpoints, serialize, duration,
    bytes, integer, buildPolicy, policyInfo, observationLoss, repeatedUnknown, deviceAddresses, detailRows,
    detailSizes, detailBudget, pageFilters, addressKey, bytePair, hourSummary, traffic, rates };
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  else scope.FlowLoomModel = model;
})(typeof window === 'undefined' ? null : window);



