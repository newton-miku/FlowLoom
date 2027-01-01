// SPDX-License-Identifier: GPL-2.0-only
// Dashboard is tested with a synthetic status snapshot. No network or LuCI is used.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');
const identity = require('../htdocs/luci-static/resources/flowloom/identity.js');

const root = {
  classList: { add() {} },
  addEventListener() {},
  querySelectorAll() { return []; },
  querySelector() { return null; },
  set innerHTML(value) { this.html = value; }
};
const status = {
  online: true, uptime: 7463, age: 1, mode: 'observe', interface: 'br-lan', profile: 'small',
  detail_left: 0, rules: { version: 2, count: 634 },
  stats: {
    up_bytes: '1100', down_bytes: '9100', accounted_up_bytes: '1000',
    accounted_down_bytes: '8000', unknown_up_bytes: '150', unknown_down_bytes: '700',
    packets: '100', flows: 12, known: 9, unknown: 3, dropped: 0,
    rejected: 0, evicted: 0, orphaned: 0, sample_full: 0
  },
  services: [
    { id: 1001, name: 'GitHub', flows: 5, up_bytes: '600', down_bytes: '5000' },
    { id: 1002, name: '飞书', flows: 4, up_bytes: '250', down_bytes: '2300' }
  ],
  devices: [{ client: 'device-001', flows: 12, up_bytes: '1000', down_bytes: '8000' }],
  reasons: [{ reason: 'no_evidence', flows: 3 }],
  rates: [[2000, 20, 100], [1000, 30, 130], [0, 40, 160]]
};
const catalog = { services: [
  { id: 1001, name: 'GitHub', category: '开发者' },
  { id: 1002, name: '飞书', category: '办公' }
] };

const context = vm.createContext({
  FlowLoomModel: model,
  window: {},
  setInterval() { return 1; },
  clearInterval() {},
  document: { createElement() { return {}; } }
});
context.window = context;
vm.runInContext(fs.readFileSync(path.join(__dirname,
  '../htdocs/luci-static/resources/flowloom/render.js'), 'utf8'), context);

const app = context.FlowLoomUI.mount(root, {
  status() { return status; },
  catalog() { return catalog; },
  settings() { return { enabled: true }; },
  policy() { return { installed: false }; }
}, { canWrite: false, demo: true })._flowloom;
app.state.status = status;
app.state.catalog = catalog;

const traffic = model.traffic(status, catalog);
assert.equal(traffic.matched, true);
assert.equal(traffic.accounted.total, 9000n);
assert.equal(traffic.coverage, 8150 / 9000);
const protocolItems = [
  { id: 'dns', label: '疑似 DNS', confidence: 'port_hint', flows: 5, up_bytes: '40', down_bytes: '60' },
  { id: 'stun_binding', label: 'STUN Binding 请求', confidence: 'header', flows: 2,
    up_bytes: '200', down_bytes: '600' },
  { id: 'ssdp', label: 'SSDP 发现', confidence: 'address_port', flows: 3, up_bytes: '50', down_bytes: '50' }
];
const withProtocols = { ...status, protocols: protocolItems,
  stats: { ...status.stats, up_bytes: '123456789', down_bytes: '987654321' } };
assert.equal(model.traffic(withProtocols, catalog).coverage, traffic.coverage);
assert.equal(model.traffic({ ...withProtocols, mode: 'count' }, catalog).coverage, null);
assert.equal(model.traffic({ ...withProtocols, services: [] }, catalog).coverage, null);
assert.deepEqual(traffic.categories.map(x => x.name), ['开发者', '办公', '未识别']);
assert.equal(model.rates(status).at(-1)[0], 0);

app.state.loading = false;
const panel = app.protocols(protocolItems, true);
assert.ok(panel.indexOf('STUN Binding 请求') < panel.indexOf('疑似 DNS'));
assert.ok(panel.indexOf('疑似 DNS') < panel.indexOf('SSDP 发现'));
assert.match(panel, /width:80\.00%/);
assert.match(panel, /端口提示/);
assert.match(panel, /地址和端口/);
assert.match(panel, /报文头/);
assert.match(app.protocols(undefined, true), /当前核心未提供协议统计/);
assert.match(app.protocols([], true), /暂无协议线索/);
assert.doesNotMatch(app.protocols([{ ...protocolItems[0], label: '<script>' }]), /<script>/);
app.state.status = { ...withProtocols, mode: 'count' };
assert.match(app.protocols(protocolItems, true), /仅计数模式不分析协议/);
assert.doesNotMatch(app.protocols(protocolItems, true), /疑似 DNS/);
app.state.status = withProtocols;
app.wan = { available: true, running: true, up_bytes: '1234567890', down_bytes: '9876543210' };
assert.match(app.overview(), /90\.6%/);
app.wan = null;
app.state.status = status;
for (const method of ['reasons', 'gaps']) {
  const value = row => app[method]([{ flows: 3, reason: 'no_evidence', ...row }]);
  assert.match(value({ up_bytes: '150', down_bytes: '700' }), /上传 150 B · 下载 700 B">850 B<\/span>3 条/);
  assert.match(value({ up_bytes: 0, down_bytes: '0' }), />0 B<\/span>3 条/);
  for (const bad of [undefined, -1, NaN, '', 'invalid', Number.MAX_SAFE_INTEGER + 1, [3]]) {
    assert.doesNotMatch(value({ up_bytes: '23', down_bytes: bad }), /fl-reason-size/);
  }
}
assert.equal(model.bytePair({ up_bytes: '9007199254740993', down_bytes: '2' }).total, 9007199254740995n);

const causes = [
  { reason: 'no_evidence', flows: 6, up_bytes: '120', down_bytes: '180' },
  { reason: 'no_rule', flows: 1, up_bytes: '800', down_bytes: '100' }
];
for (const method of ['reasons', 'gaps']) {
  const html = app[method](causes);
  assert.ok(html.indexOf('无匹配规则') < html.indexOf('缺少证据'));
  if (method === 'gaps') {
    assert.match(html, /width:75\.00%/);
    assert.match(html, /按流量降序/);
  }
  const uncertainty = app[method]([{ reason: 'no_evidence', flows: 6 }, causes[1]]);
  assert.ok(uncertainty.indexOf('缺少证据') < uncertainty.indexOf('无匹配规则'));
  assert.doesNotMatch(uncertainty, />0 B<|按流量降序/);
}
assert.equal(causes[0].reason, 'no_evidence');
app.state.status = { ...status, reasons: causes,
  gaps: [{ reason: 'udp_443', flows: 6, up_bytes: '120', down_bytes: '180' }] };
assert.doesNotMatch(app.rules(), /UDP 443/);
app.reasonGroup = 'detail';
assert.match(app.rules(), /UDP 443/);
assert.doesNotMatch(app.rules(), /无匹配规则|900 B/);
delete app.reasonGroup;
app.state.status = status;

// Inventory is keyed by an anonymous client ID within one daemon run. One
// physical device can have multiple IDs, and an IP can be reused by another MAC.
function testDeviceGroups() {
  const epoch = 'run-42', mac = 'f0:ee:7a:12:34:56', ipv4 = '192.0.2.10', ipv6 = '2001:db8::10';
  const sample = {
    ...status, device_epoch: epoch, devices: [
      { client: 'v6', up_bytes: '9007199254740993', down_bytes: '7', flows: '9007199254740993' },
      { client: 'v4', up_bytes: '10', down_bytes: '30', flows: 20 },
      { client: 'other', up_bytes: '1', down_bytes: '42', flows: 2 }
    ]
  };
  const inventory = {
    device_epoch: epoch, interface: sample.interface, devices: [
      { client: 'v4', mac, ip: ipv4, ips: [ipv4, ipv6], alias: '桌面主机',
        link_kind: 'wired', iface: 'lan2', link_rate_mbps: 1000 },
      { client: 'other', mac: '02:11:22:33:44:55', ip: ipv4, private_mac: false },
      { client: 'v6', mac: mac.toUpperCase(), ip: ipv6, hostname: 'desktop', link_kind: 'unknown' },
      { client: 'idle', mac: '00:11:22:33:44:56', ip: '192.0.2.11' }
    ]
  };
  const grouped = model.traffic(sample, catalog, undefined, inventory);
  assert.equal(grouped.deviceEpochMatched, true);
  assert.equal(grouped.devices.length, 2);
  const [desktop, other] = grouped.devices;
  assert.equal(desktop.mac, mac);
  assert.deepEqual(desktop.clients, ['v6', 'v4']);
  assert.deepEqual(desktop.ips, [ipv4, ipv6]);
  assert.deepEqual(desktop.addressRows, [
    { client: 'v4', ip: ipv4, family: 'IPv4', kind: 'IPv4', up: 10n, down: 30n, total: 40n, flows: 20n },
    { client: 'v6', ip: ipv6, family: 'IPv6', kind: 'IPv6', up: 9007199254740993n, down: 7n,
      total: 9007199254741000n, flows: 9007199254740993n }
  ], 'prefer the IP of each client over any secondary addresses in ips');
  assert.equal(desktop.ip, ipv4);
  assert.equal(desktop.hostname, 'desktop');
  assert.equal(desktop.name, '桌面主机');
  assert.equal(desktop.link_kind, 'wired');
  assert.equal(desktop.iface, 'lan2');
  assert.equal(desktop.link_rate_mbps, 1000);
  assert.equal(desktop.up, 9007199254741003n);
  assert.equal(desktop.down, 37n);
  assert.equal(desktop.flows, 9007199254741013n);
  assert.equal(desktop.total, 9007199254741040n);
  assert.equal(desktop.value, desktop.total);
  assert.deepEqual(other.clients, ['other']);
  assert.equal(other.addressRows[0].client, 'other');
  assert.equal(other.addressRows[0].down, 42n);
  assert.equal(other.ip, ipv4);
  assert.equal(other.total, 43n);
  assert.equal(other.private_mac, true, 'a locally administered MAC stays private');
  assert.deepEqual(model.traffic(sample, catalog, 'down', inventory).devices.map(x => x.value), [42n, 37n]);
  assert.deepEqual(model.traffic(sample, catalog, 'up', inventory).devices.map(x => x.value), [desktop.up, 1n]);
  assert.deepEqual(model.traffic({ ...sample, devices: [] }, catalog, undefined, inventory).devices, []);

  for (const [s, info] of [
    [sample, undefined],
    [sample, { ...inventory, device_epoch: 'run-41' }],
    [sample, { ...inventory, interface: 'br-guest' }],
    [{ ...sample, device_epoch: '' }, { ...inventory, device_epoch: '' }]
  ]) {
    const result = model.traffic(s, catalog, undefined, info);
    assert.equal(result.deviceEpochMatched, false);
    assert.equal(result.devices.length, 3);
    for (const row of result.devices) {
      assert.equal(row.name, row.client);
      assert.equal(row.mac, '');
      assert.deepEqual(row.ips, []);
      assert.deepEqual(row.addressRows, [{ client: row.client, ip: '', kind: '', family: '',
        up: row.up, down: row.down, total: row.total, flows: row.flows }]);
    }
  }
}

function testAddressRows() {
  const header = { device_epoch: 'run-7', interface: 'br-lan' };
  const addresses = [
    ['ula', 'FD00::a'], ['public', '2400:abcd::a'], ['v4', '198.51.100.10'],
    ['link', 'fe80::a'], ['unknown', 'ff02::a'], ['other', '3fff::a'], ['ula2', 'fc00::a']
  ];
  const sample = { ...header, devices: addresses.map(([client], i) =>
    ({ client, up_bytes: i, down_bytes: 10 + i, flows: 20 + i })) };
  const inventory = { ...header, devices: addresses.map(([client, ip]) =>
    ({ client, ip, mac: '02:00:00:00:00:01' })).reverse() };
  for (const direction of ['total', 'up', 'down']) {
    const devices = model.traffic(sample, catalog, direction, inventory).devices;
    assert.equal(devices.length, 1);
    const [d] = devices;
    assert.deepEqual(d.addressRows.map(x => [x.client, x.ip, x.kind]), [
      ['v4', '198.51.100.10', 'IPv4'], ['public', '2400:abcd::a', 'IPv6 公网'],
      ['ula', 'FD00::a', 'IPv6 内网'], ['ula2', 'fc00::a', 'IPv6 内网'],
      ['link', 'fe80::a', 'IPv6 链路本地'], ['other', '3fff::a', 'IPv6'], ['unknown', '', '']
    ]);
    for (const row of d.addressRows) {
      const source = sample.devices.find(x => x.client === row.client);
      assert.equal(row.up, BigInt(source.up_bytes));
      assert.equal(row.down, BigInt(source.down_bytes));
      assert.equal(row.flows, BigInt(source.flows));
    }
    for (const field of ['up', 'down', 'total', 'flows'])
      assert.equal(d.addressRows.reduce((n, x) => n + x[field], 0n), d[field]);
  }
}

function testInterfaceScopes() {
  const header = { device_epoch: 'run-8', interface: 'br-lan,br-guest' };
  const mac = '02:00:00:00:00:11';
  const addresses = [
    ['v4', '192.0.2.10', 10, mac], ['v6', '2001:db8::10', 10, mac], ['ula', 'fd00::10', 10, mac],
    ['v4', '192.0.2.10', 20, mac], ['other', '192.0.2.11', 10, '02:00:00:00:00:22']
  ];
  const sample = { ...header, devices: addresses.map(([client, _, ifindex]) =>
    ({ client, ifindex, up_bytes: '3', down_bytes: '7', flows: 1 })) };
  const inventory = { ...header, interfaces: { 10: 'br-lan', 20: 'br-guest' },
    devices: addresses.map(([client, ip, ifindex, address]) =>
      ({ client, ip, ifindex, mac: address, hostname: 'Test-Desktop' })).reverse() };
  const traffic = model.traffic(sample, catalog, undefined, inventory);
  assert.equal(traffic.devices.length, 3, 'equal hostnames or MACs on separate LANs must not collapse');
  const [desktop, guest] = traffic.devices;
  assert.equal(desktop.total, 30n);
  assert.equal(desktop.flows, 3n);
  assert.equal(desktop.observer, 'br-lan');
  assert.deepEqual(desktop.clients, ['v4', 'v6', 'ula']);
  assert.equal(guest.total, 10n);
  assert.equal(guest.observer, 'br-guest');
  const selected = model.deviceAddresses(traffic, desktop.key, inventory);
  assert.equal(selected.addresses.size, 3);
  assert.equal(selected.conflicts.size, 0);
  const context = { type: 'device', addresses: selected.addresses };
  assert.deepEqual(model.pageFilters('all', '', context, catalog),
    ['all', '', '192.0.2.10@10,2001:db8:0:0:0:0:0:10@10,fd00:0:0:0:0:0:0:10@10', '']);
  const rows = addresses.map(([, client, ifindex]) =>
    ({ id: 0, client, ifindex, dst: '198.51.100.5', port: 443, proto: 'tcp' }));
  rows.push({ ...rows[0], ifindex: undefined });
  assert.deepEqual(model.detailRows(rows, context, catalog), rows.slice(0, 3));
  assert.deepEqual(model.repeatedUnknown(rows), []);
  assert.match(model.serialize(rows, 'csv'), /last,gap,ifindex,protocol,protocol_confidence/);
  assert.equal(JSON.parse(model.serialize([rows[0]], 'ndjson')).ifindex, 10);
  const duplicate = { ...inventory, devices: inventory.devices.concat({ ...inventory.devices.at(-1), client: 'reused' }) };
  const linked = model.deviceAddresses(traffic, desktop.key, duplicate);
  assert.deepEqual([...linked.conflicts], ['192.0.2.10@10']);
  assert.equal(linked.addresses.size, 2);
}

function testAnonymousDevices() {
  const counters = { up_bytes: '2', down_bytes: '3' };
  const devices = model.traffic({ devices: [
    { ...counters, mac: '00:00:00:00:00:00' },
    { ...counters, mac: '01:00:5e:00:00:01' },
    { ...counters, ip: '192.0.2.3' },
    { ...counters, ip: '192.0.2.4' }
  ] }, catalog).devices;
  assert.equal(new Set(devices.map(x => x.key)).size, 4, 'anonymous rows must not share an empty client ID');
  assert.deepEqual(devices.map(x => x.name), ['未知设备', '未知设备', '192.0.2.3', '192.0.2.4']);
  for (const row of devices) {
    assert.deepEqual(row.clients, []);
    assert.equal(row.mac, '');
    assert.equal(row.total, 5n);
    assert.equal(row.flows, null);
    assert.equal(row.addressRows[0].flows, null);
  }
  const invalid = ['::', ':::', '2001:::1', '2001:db8::1::2', '2001:db8:1:2:3:4:5',
    '2001:db8:1:2:3:4:5:6:7', '2001:db8::1:2:3:4:5:6', '2001:db8::10000', 'ff02::1',
    '2001:db8::z', '0.0.0.0', '224.0.0.1', '192.0.2.256', null, 42];
  const [row] = model.traffic({ devices: [{ ...counters, ip: '2001:::1',
    ips: [...invalid, '2001:db8::2', '2001:db8:1:2:3:4:5:6'] }] }, catalog).devices;
  assert.deepEqual(row.ips, ['2001:db8::2', '2001:db8:1:2:3:4:5:6']);
  assert.equal(row.ip, '2001:db8::2');
  assert.equal(row.addressRows.length, 1, 'one tally cannot be counted twice');
  assert.equal(row.addressRows[0].ip, '', 'cannot choose between multiple secondary addresses');
  const [single] = model.traffic({ devices: [{ ...counters, ips: ['192.0.2.7', '192.0.2.7'] }] }, catalog).devices;
  assert.equal(single.addressRows[0].ip, '192.0.2.7');
  const [conflict] = model.traffic({ device_epoch: '8', devices: [
    { ...counters, client: 'a', ip: '192.0.2.8' }
  ] }, catalog, undefined, { device_epoch: '8', devices: [{ client: 'a', ip: '192.0.2.9' }] }).devices;
  assert.equal(conflict.addressRows[0].ip, '', 'do not guess an IP when two sources disagree');
}

testDeviceGroups();
testInterfaceScopes();
testAddressRows();
testAnonymousDevices();

const html = app.overview();
for (const text of ['<h1>仪表盘</h1>', '已计量总流量', '实时流量',
  '应用类别占比', '应用流量排行', '设备流量排行', 'GitHub', '下载', '上传',
  'fl-donut', 'fl-app-icon', 'fl-device-rank']) {
  assert.ok(html.includes(text), text);
}
assert.match(html, /<svg class="fl-chart"/);
assert.match(html, /--fl-bar:/);
assert.match(html, /fl-donut-segment/);
assert.match(html, /fl-rank-track/);
assert.ok(html.includes('Top 5 · 按总流量'));
assert.doesNotMatch(html, /data-fl-access=/);
assert.ok(html.includes('--fl-rank-down-share:88.89%'));
assert.ok(html.includes('fl-rank-down">↓ 7.8 KiB'));
assert.ok(html.includes('fl-rank-up">↑ 1000 B'));
for (const expected of ['本次启动', '2 小时 4 分钟', 'TCX 可见 10.0 KiB', '8.8 KiB',
  '已识别流量</span><b>8.0 KiB', '90.6%', '未识别 850 B']) assert.ok(html.includes(expected), expected);
assert.match(app.rules(), /硬件加速可能绕过 TCX 观察点/);
app.state.status = { ...status, online: false, uptime: -1 };
assert.doesNotMatch(app.overview(), /TCX 可见 10.0 KiB|2 小时 4 分钟/);
app.state.status = { ...status, stats: { ...status.stats, unknown_up_bytes: '9000' } };
assert.match(app.overview(), /TCX 可见流量/);
assert.doesNotMatch(app.overview(), /90.6%|已识别流量<\/span><b>8.0 KiB/);
app.state.status = status;

const deviceDetail = app.deviceDetail({
  client: 'device-001', name: '客厅电脑', brand: '联想', type: '电脑',
  ip: '192.0.2.10', ips: ['192.0.2.10', '2001:db8::10'],
  mac: '02:11:22:33:44:55', private_mac: true, link_kind: 'wireless',
  iface: 'wlan0', band: '5', rssi_dbm: -52, link_rate_mbps: 866,
  up: '1000', down: '8000', flows: 12, identity_source: 'DHCP + OUI'
});
for (const text of ['fl-device-detail', '联想', '192.0.2.10 / 2001:db8::10',
  '02:11:22:33:44:55', 'DHCP + OUI', '-52 dBm', '866 Mbps', '累计上行'])
  assert.ok(deviceDetail.includes(text), text);
assert.ok(app.deviceDetail({ client: 'device-002' }).includes('>—</b>'), 'missing device fields use placeholders');
context.FlowLoomIdentity = { describe() { return { brand: '', type: '' }; } };
assert.match(app.deviceDetail({ client: 'device-003', brand: 'RPC 品牌', type: 'RPC 类型' }), /RPC 品牌/);
assert.match(app.deviceDetail({ client: 'device-003', brand: 'RPC 品牌', type: 'RPC 类型' }), /RPC 类型/);
context.FlowLoomIdentity = identity;
const mixedSource = app.deviceDetail({ hostname: '123456Station', mac: 'f0:ee:7a:12:34:56' });
assert.match(mixedSource, /主机名<\/span><b[^>]*>123456Station</);
assert.match(mixedSource, /品牌来源<\/span><b[^>]*>MAC 厂商前缀（OUI）</);
assert.match(mixedSource, /类型来源<\/span><b[^>]*>主机名</);
const xiaomiEcosystem = app.deviceDetail({ hostname: 'lumi-acpartner-1', mac: 'cc:eb:5e:12:34:56' });
assert.match(xiaomiEcosystem, /品牌<\/span><b[^>]*>小米</);
assert.match(xiaomiEcosystem, /类型<\/span><b[^>]*>智能设备</);
assert.match(xiaomiEcosystem, /品牌来源<\/span><b[^>]*>MAC 厂商前缀（OUI）</);
const component = app.deviceDetail({ hostname: 'ThinkPad-T14', mac: '00:1c:bf:12:34:56' });
assert.match(component, /品牌<\/span><b[^>]*>联想</);
assert.match(component, /MAC 登记厂商<\/span><b[^>]*>英特尔</);
const privateDevice = app.deviceDetail({ mac: '00:1c:bf:12:34:56', private_mac: true });
assert.match(privateDevice, /MAC 登记厂商<\/span><b[^>]*>私有地址，未查询</);
assert.doesNotMatch(privateDevice, /英特尔/);
const manual = app.deviceDetail({ hostname: 'phone', kind: '笔记本', alias: '书房设备' });
assert.match(manual, /类型来源<\/span><b[^>]*>手动设置</);
assert.match(manual, /IP 地址<\/span><b[^>]*>—</);
assert.doesNotMatch(app.deviceDetail({ hostname: '<i>bad</i>' }), /<i>bad<\/i>/);

status.mode = 'count';
const countHtml = app.overview();
assert.ok(countHtml.includes('仅计数模式，不采集应用分类'));
app.destroy();

async function testInventoryCache() {
  let now = 100000, epoch = '1-1', calls = 0;
  context.Date = class extends Date { static now() { return now; } };
  const valid = { device_epoch: epoch, devices: [{ client: 'device-001', ip: '192.0.2.50' }] };
  let answer = valid, iface = status.interface;
  const dashboard = context.FlowLoomUI.mount(root, {
    status() { return { ...status, mode: 'observe', device_epoch: epoch, interface: iface }; },
    catalog() { return catalog; },
    devices() { ++calls; return answer; }
  }, { page: 'overview', canWrite: true, url: target => '#' + target })._flowloom;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(dashboard.deviceInfoAt, now);
  assert.equal(dashboard.state.deviceInfo, valid);
  for (const time of [105000, 110000, 115000, 119999]) {
    now = time;
    await dashboard.refresh();
    assert.equal(calls, 1, 'cache miss inside the 20 second interval');
    assert.equal(dashboard.deviceInfoAt, 100000, 'reading the cache extended its lifetime');
  }
  now = 120000;
  answer = Promise.reject(new Error('temporary failure'));
  await dashboard.refresh();
  assert.equal(calls, 2);
  assert.equal(dashboard.deviceInfoAt, 100000, 'a failed request refreshed the cache');
  assert.ok(!dashboard.failed, 'optional inventory failure should not hide the dashboard');
  now += 5000;
  answer = { device_epoch: epoch, devices: [] };
  await dashboard.refresh();
  assert.equal(calls, 3);
  assert.equal(dashboard.deviceInfoAt, now, 'a valid empty snapshot must be cacheable');
  now += 5000;
  epoch = '2-1';
  answer = valid;
  await dashboard.refresh();
  assert.equal(calls, 4, 'new daemon epoch must bypass the cache');
  assert.equal(dashboard.deviceInfoAt, 125000, 'a mismatched response refreshed the cache');
  assert.ok(!dashboard.state.deviceInfo.device_epoch, 'previous daemon inventory persisted');
  answer = { device_epoch: epoch, devices: valid.devices };
  await dashboard.refresh();
  assert.equal(calls, 5);
  assert.equal(dashboard.state.deviceInfo, answer);
  assert.equal(dashboard.deviceInfoAt, now);
  // An earlier helper omitted the interface. Its cached inventory must still
  // be invalidated on a bridge change even if the epoch does not change.
  dashboard.state.selectedDeviceKey = 'device-001';
  now += 5000;
  iface = 'br-guest';
  answer = { device_epoch: epoch, interface: 'br-lan', devices: valid.devices };
  await dashboard.refresh();
  assert.equal(calls, 6, 'interface change must bypass the cache');
  assert.equal(dashboard.state.selectedDeviceKey, '');
  assert.ok(!dashboard.state.deviceInfo.device_epoch, 'previous bridge inventory persisted');
  assert.equal(dashboard.deviceInfoAt, now - 5000, 'a mismatched bridge refreshed the cache');
  answer = { ...answer, interface: iface };
  await dashboard.refresh();
  assert.equal(calls, 7, 'retry immediately after a mismatched bridge');
  assert.equal(dashboard.state.deviceInfo, answer);
  assert.equal(dashboard.deviceInfoAt, now);
  dashboard.destroy();
}

testInventoryCache().then(() => {
  console.log('Dashboard traffic, categories, rates, device details and cache expiry passed');
}).catch(error => { console.error(error); process.exitCode = 1; });
