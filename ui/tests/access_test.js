// SPDX-License-Identifier: GPL-2.0-only
// Access detail scope, lease revocation and export rendering regression.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');

const wait = () => new Promise(resolve => setImmediate(resolve));
const status = {
  online: true, age: 1, mode: 'observe', interface: 'br-lan', device_epoch: 'run-1',
  detail_left: 30, stats: { accounted_up_bytes: '40', accounted_down_bytes: '400',
    unknown_up_bytes: '10', unknown_down_bytes: '100' },
  services: [
    { id: 1, name: 'Alpha', flows: 2, up_bytes: '10', down_bytes: '100' },
    { id: 2, name: 'Beta', flows: 1, up_bytes: '20', down_bytes: '200' },
    { id: 3, name: 'Gamma', flows: 1, up_bytes: '0', down_bytes: '0' }
  ],
  devices: [{ client: 'c1', flows: 2, up_bytes: '10', down_bytes: '100' },
    { client: 'c2', flows: 1, up_bytes: '5', down_bytes: '10' }]
};
const catalog = { services: [
  { id: 1, name: 'Alpha', category: '办公' },
  { id: 2, name: 'Beta', category: '视频' },
  { id: 3, name: 'Gamma', category: '办公' }
] };
const inventory = { device_epoch: 'run-1', interface: 'br-lan', devices: [
  { client: 'c1', ip: '192.0.2.10', mac: '02:00:00:00:00:01' },
  { client: 'c2', ip: '2001:db8::10', mac: '02:00:00:00:00:01' }
] };
const rows = [
  { client: '192.0.2.10', dst: '198.51.100.1', sport: 50001, port: 443, proto: 'tcp',
    host: 'alpha.example', id: 1, name: 'Alpha', reason: 'none', evidence: 'tls_sni',
    flows: 1, up_bytes: '10', down_bytes: '100', last: 1 },
  { client: '192.0.2.10', dst: '198.51.100.2', sport: 50002, port: 443, proto: 'tcp',
    host: '', id: 0, name: '', reason: 'no_evidence', evidence: 'none',
    flows: 1, up_bytes: '20', down_bytes: '200', last: 2 },
  { client: '2001:db8::10', dst: '198.51.100.3', sport: 50003, port: 53, proto: 'udp',
    host: 'dns.example', id: 2, name: 'Beta', reason: 'none', evidence: 'endpoint',
    flows: 1, up_bytes: '1', down_bytes: '2', last: 3 }
];

assert.deepEqual(model.detailRows(rows, { type: 'service', id: 1 }, catalog), [rows[0]]);
assert.deepEqual(model.detailRows(rows, { type: 'category', category: '办公' }, catalog), [rows[0]]);
assert.deepEqual(model.detailRows(rows, { type: 'other', categories: ['视频'] }, catalog), [rows[2]]);
assert.deepEqual(model.detailRows(rows, { type: 'unknown' }, catalog), [rows[1]]);

const traffic = model.traffic({ ...status }, catalog, undefined, inventory);
assert.equal(traffic.deviceEpochMatched, true);
const linked = model.deviceAddresses(traffic, traffic.devices[0].key, inventory);
assert.deepEqual([...linked.addresses].sort(), ['192.0.2.10', '2001:db8:0:0:0:0:0:10'].sort());

const conflictInfo = { ...inventory, devices: [
  ...inventory.devices, { client: 'c3', ip: '192.0.2.10', mac: '02:00:00:00:00:02' }
] };
const conflict = model.deviceAddresses(traffic, traffic.devices[0].key, conflictInfo);
assert.equal(conflict.addresses.has('192.0.2.10'), false);
assert.ok(conflict.conflicts.has('192.0.2.10'));

function harness(canWrite = true, page = 'overview') {
  const listeners = {}, calls = [], timers = new Map(), downloads = [];
  let now = 0, timer = 0;
  class Clock extends Date {
    static now() { return now; }
  }
  const root = {
    classList: { add() {} },
    addEventListener(type, fn) { listeners[type] = fn; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    set innerHTML(value) { this.html = value; }
  };
  const context = vm.createContext({
    FlowLoomModel: model, Date: Clock, Blob,
    setInterval() { return 1; }, clearInterval() {},
    setTimeout(callback, delay) { timers.set(++timer, { callback, until: now + delay }); return timer; },
    clearTimeout(id) { timers.delete(id); },
    document: { createElement() {
      return { click() {}, innerHTML: '', querySelector() { return { replaceWith() {} }; } };
    } },
    URL: { createObjectURL(blob) { downloads.push(blob); return 'blob:test'; }, revokeObjectURL() {} }
  });
  context.window = context;
  vm.runInContext(fs.readFileSync(path.join(__dirname,
    '../htdocs/luci-static/resources/flowloom/render.js'), 'utf8'), context);
  let pending;
  const live = { ...status };
  const api = {
    status() { calls.push('status'); return Promise.resolve({ ...live }); },
    catalog() { calls.push('catalog'); return Promise.resolve(catalog); },
    devices() { calls.push('devices'); return Promise.resolve(inventory); },
    records() { calls.push('records'); return pending ? pending.promise : Promise.resolve({ rows, evicted: 2 }); },
    settings() { calls.push('settings'); return { enabled: true }; },
    detail() { throw new Error('Opening a dialog must never start collection'); }
  };
  const app = context.FlowLoomUI.mount(root, api, {
    canWrite, page, url: target => '#' + target
  })._flowloom;
  return { app, root, api, calls, live, downloads, timers,
    advance(ms) {
      now += ms;
      for (const [id, event] of timers) if (event.until <= now) {
        timers.delete(id);
        event.callback();
      }
    },
    defer(value) {
    pending = {};
    pending.promise = new Promise(resolve => { pending.resolve = () => resolve(value); });
    return pending;
  } };
}

async function pagedScopes() {
  const h = harness(), { app, api, live, downloads } = h;
  const iface = 'br-lan,br-guest';
  Object.assign(live, { interface: iface, detail_epoch: 'detail-1', detail_paging: true,
    detail_count: 4, detail_capacity: 512, devices: status.devices.map(row => ({ ...row, ifindex: 10 }))
      .concat({ ...status.devices[0], ifindex: 20 }) });
  const info = { ...inventory, interface: iface, interfaces: { 10: 'br-lan', 20: 'br-guest' },
    devices: inventory.devices.map(row => ({ ...row, ifindex: 10 })).concat({ ...inventory.devices[0], ifindex: 20 }) };
  api.devices = () => info;
  const pages = [];
  const originalRows = rows.map((row, i) => ({ ...row, ifindex: 10, seq: String(4 - i) }))
    .concat({ ...rows[0], ifindex: 20, seq: '1', host: 'other.example' });
  const reply = records => ({ ok: true, gap: false, epoch: 'detail-1', total: 4, capacity: 512,
    evicted: 0, next: '', rows: records });
  const rpc = api.records_page = (cursor, limit, scope, ids, clients, query) => {
    pages.push([cursor, limit, scope, ids, clients, query]);
    let result = model.matchRecords(originalRows, scope, query);
    if (ids) result = result.filter(row => ids.split(',').includes(String(row.id)));
    if (clients) result = model.detailRows(result, { type: 'device', addresses: new Set(clients.split(',')) });
    return reply(cursor === 'oldest' ? result.reverse() : result);
  };
  await wait();
  await app.refresh();
  const key = 'mac:' + info.devices[0].mac + '@10';
  for (const [type, id, count, scope, ids, clients] of [
    ['service', '1', 2, 'known', '1', ''], ['category', '办公', 2, 'known', '1,3', ''],
    ['unknown', '未识别', 1, 'unknown', '', ''],
    ['device', key, 3, 'all', '', '192.0.2.10@10,2001:db8:0:0:0:0:0:10@10']
  ]) {
    await app.openAccess(type, id);
    assert.deepEqual(pages.at(-1), ['', 32, scope, ids, clients, '']);
    assert.equal(app.state.detailContext.rows.length, count);
    if (type === 'device') {
      assert.doesNotMatch(app.accessDialog(), /other\.example/);
      app.state.detailContext.query = '  alpha    tcp ';
      await app.action('access-ndjson');
      assert.deepEqual(pages.at(-1), ['oldest', 64, scope, ids, clients, 'alpha tcp']);
      assert.equal(JSON.parse(await downloads[0].text()).ifindex, 10);
    }
    app.closeAccess();
  }
  api.records_page = () => reply(originalRows);
  await app.openAccess('device', key);
  assert.equal(app.state.detailContext.phase, 'error', 'cross-interface overfetch must be rejected');
  app.closeAccess();
  api.records_page = rpc;
  await app.openAccess('device', key);
  let checks = 0;
  api.devices = () => ++checks === 1 ? info : { ...info, devices: info.devices.slice(1) };
  await app.action('access-csv');
  assert.equal(app.state.detailContext.phase, 'unlinked');
  assert.equal(downloads.length, 1);
  app.closeAccess();
  api.devices = () => info;
  await app.openAccess('service', '1');
  const late = h.defer(reply([originalRows[0]]));
  api.records_page = () => late.promise;
  const queued = app.action('access-csv');
  await wait();
  h.advance(live.detail_left * 1000);
  late.resolve();
  await queued;
  assert.equal(app.state.detailContext.phase, 'expired');
  assert.equal(downloads.length, 1);
  app.destroy();
}

(async () => {
  await pagedScopes();
  for (const page of ['overview', 'services', 'unknown', 'capture']) {
    const h = harness(false, page);
    await wait();
    assert.doesNotMatch(h.root.html, /data-fl-access=|点击设备查看详情|alpha\.example|192\.0\.2\.10/);
    await h.app.openAccess('service', '1');
    await h.app.action('access-ndjson');
    assert.equal(h.app.state.detailContext, null);
    assert.ok(h.calls.every(name => ['status', 'catalog'].includes(name)));
    assert.equal(h.downloads.length, 0);
    h.app.destroy();
  }
  const h = harness();
  const { app, root, api, calls, live, downloads } = h;
  await wait();
  assert.match(root.html, /Top 5 · 点击设备查看详情/);
  assert.match(root.html, /Top 5 · 点击应用查看明细/);
  const rendered = app.recordTable([{ ...rows[0], host: 'release-assets.<unsafe>&example.com' }]);
  assert.match(rendered, /<th>域名 \/ 目标 IP<\/th><th>协议 \/ 目标端口<\/th><th>客户端<\/th>/);
  assert.match(rendered, /release-assets\.<wbr>&lt;unsafe&gt;&amp;example\.<wbr>com/);
  assert.doesNotMatch(rendered, /<unsafe>/);
  assert.match(rendered, /TCP \/ 443<small>源端口 50001<\/small><\/td><td>192\.0\.2\.10<\/td>/);
  assert.equal(calls.includes('records'), false);
  assert.equal(calls.includes('settings'), false);
  for (const [left, online, phase] of [[0, true, 'off'], [null, true, 'error'],
    ['7', true, 'error'], [604801, true, 'error'], [30, false, 'error']]) {
    live.detail_left = left;
    live.online = online;
    await app.openAccess('service', '1');
    assert.equal(app.state.detailContext.phase, phase);
    assert.doesNotMatch(app.accessDialog(), /access-csv|alpha\.example/);
    if (phase === 'off') assert.match(app.accessDialog(), /前往采集设置/);
    await app.action('access-csv');
    assert.equal(calls.includes('records'), false);
    app.closeAccess();
  }
  Object.assign(live, { online: true, detail_left: 604800 });
  await app.openAccess('service', '1');
  assert.equal(app.state.detailContext.until, 604800000);
  h.advance(604799999);
  assert.equal(app.state.detailContext.phase, 'ready');
  h.advance(1);
  assert.equal(app.state.detailContext.phase, 'expired');
  assert.equal(app.state.detailContext.rows.length, 0);
  assert.doesNotMatch(app.accessDialog(), /alpha\.example/);
  await app.action('access-csv');
  assert.equal(downloads.length, 0);
  app.closeAccess();
  live.detail_left = 30;
  await app.openAccess('service', '1');
  assert.equal(app.state.detailContext.phase, 'ready');
  assert.equal(app.state.detailContext.rows.length, 1);
  assert.match(app.accessDialog(), /alpha\.example/);
  assert.match(app.accessDialog(), /198\.51\.100\.1/);
  assert.match(app.accessDialog(), /导出 CSV/);
  app.state.detailContext.query = '198.51.100.1';
  assert.match(app.accessRows(), /1 \/ 1 条记录/);
  app.state.detailContext.query = 'does-not-exist';
  assert.match(app.accessRows(), /当前筛选没有记录/);

  await app.action('access-ndjson');
  assert.equal(downloads.length, 0);
  app.state.detailContext.query = 'alpha';
  await app.action('access-ndjson');
  assert.equal(downloads.length, 1);
  assert.deepEqual(JSON.parse(await downloads[0].text()).sport, rows[0].sport);
  app.closeAccess();

  for (const [key, replacement, phase] of [['device_epoch', 'run-2', 'changed'],
    ['interface', 'br-guest', 'changed'], ['online', false, 'error'], ['detail_left', 0, 'off']]) {
    await app.openAccess('service', '1');
    const current = app.state.detailContext;
    current.query = 'alpha';
    live[key] = replacement;
    await app.refresh();
    assert.equal(current.phase, phase);
    assert.equal(current.query, '');
    assert.equal(current.rows.length, 0);
    assert.doesNotMatch(app.accessDialog(), /alpha\.example/);
    await app.action('access-csv');
    assert.equal(downloads.length, 1);
    app.closeAccess();
    live[key] = status[key];
  }
  const original = api.records;
  for (const [result, expected] of [[{ rows: [] }, /还没有采集/],
    [{ rows: [rows[1]] }, /没有此项的明细/], [null, /读取失败/]]) {
    api.records = () => result;
    await app.openAccess('service', '1');
    assert.match(app.accessDialog(), expected);
    app.closeAccess();
  }
  api.records = () => Promise.reject(new Error('denied'));
  await app.openAccess('service', '1');
  assert.equal(app.state.detailContext.phase, 'error');
  app.closeAccess();
  api.records = original;
  // A standalone records read must revalidate status after the records RPC.
  // Stopping or restarting while the RPC is in flight must not render/export
  // the stale private payload.
  app.state.tab = 'unknown';
  for (const key of ['detail_left', 'device_epoch', 'interface']) {
    Object.assign(live, { detail_left: 30, device_epoch: 'run-1', interface: 'br-lan' });
    const pendingRace = h.defer({ rows, evicted: 0 });
    const beforeRace = downloads.length;
    const raceRead = app.readDetails('csv');
    await wait();
    if (key === 'detail_left') live.detail_left = 0;
    if (key === 'device_epoch') live.device_epoch = 'run-2';
    if (key === 'interface') live.interface = 'br-guest';
    pendingRace.resolve();
    await raceRead;
    assert.equal(downloads.length, beforeRace, key + ' exported stale records');
    assert.ok(!app.state.records.rows, key + ' retained stale records');
  }
  Object.assign(live, { detail_left: 30, device_epoch: 'run-1', interface: 'br-lan' });
  // The standalone unknown-page race loop above leaves the navigation tab on
  // `unknown`. Device details are only available from the overview/services
  // contexts, so restore the normal tab before exercising the device path.
  app.state.tab = 'overview';
  const devices = api.devices;
  api.devices = () => conflictInfo;
  await app.openAccess('device', inventory.devices[0].mac);
  assert.equal(app.state.detailContext.partial, true);
  assert.deepEqual(app.state.detailContext.rows.map(x => x.sport), [50003]);
  assert.match(app.accessDialog(), /归属冲突/);
  app.closeAccess();
  api.devices = () => ({ ...inventory, device_epoch: 'wrong-run' });
  const startCalls = calls.length;
  await app.openAccess('device', inventory.devices[0].mac);
  assert.equal(app.state.detailContext.phase, 'unlinked');
  assert.equal(calls.slice(startCalls).includes('records'), false);
  app.closeAccess();
  api.devices = devices;

  const pending = h.defer({ rows, evicted: 0 });
  const read = app.openAccess('service', '1');
  await wait();
  app.closeAccess();
  pending.resolve();
  await read;
  assert.equal(app.state.detailContext, null, 'closed dialog must discard late records');

  app.state.tab = 'overview';
  await app.openAccess('unknown', '未识别');
  assert.equal(app.state.detailContext.rows.length, 1);
  assert.match(app.accessDialog(), /198\.51\.100\.2/);
  assert.doesNotMatch(app.accessDialog(), /alpha\.example/);
  app.closeAccess();
  assert.equal(app.state.detailContext, null);
  for (const revoke of ['restart', 'expiry', 'close', 'permission']) {
    await app.openAccess('service', '1');
    const current = app.state.detailContext;
    current.query = 'alpha';
    const late = h.defer({ rows, evicted: 0 });
    const queued = app.action('access-csv');
    await wait();
    if (revoke === 'restart') live.device_epoch = 'run-2';
    if (revoke === 'expiry') h.advance(live.detail_left * 1000);
    if (revoke === 'close') app.closeAccess();
    if (revoke === 'permission') app.canWrite = false;
    late.resolve();
    await queued;
    await wait();
    assert.equal(current.rows.length, 0);
    assert.equal(current.query, '');
    assert.equal(downloads.length, 1, revoke + ' exported stale rows');
    if (revoke === 'permission') {
      assert.equal(app.state.detailContext, null);
      assert.doesNotMatch(root.html, /data-fl-access=|192\.0\.2\.10/);
    }
    app.closeAccess();
    live.device_epoch = 'run-1';
  }
  app.destroy();
  assert.equal(h.timers.size, 0);
  console.log('Access scopes, address conflicts, read-only safety, export filters, expiry and delayed revocation passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
