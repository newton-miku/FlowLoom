// SPDX-License-Identifier: GPL-2.0-only
// These fixtures model the private socket replies without reading a router.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');
const render = fs.readFileSync(path.join(__dirname, '../htdocs/luci-static/resources/flowloom/render.js'), 'utf8');
const hour = 1798876800, epoch = '123-42-1', client = '192.0.2.10', mac = '02:00:00:00:00:01';
const status = { online: true, age: 1, interface: 'br-lan', device_epoch: 'run', mode: 'observe',
  detail_paging: true, detail_epoch: epoch, detail_left: 60, detail_capacity: 256, detail_count: 2,
  history: { enabled: true }, stats: { accounted_up_bytes: '20', accounted_down_bytes: '200',
    unknown_up_bytes: '10', unknown_down_bytes: '100' },
  services: [{ id: 1, name: 'Alpha', flows: 1, up_bytes: '10', down_bytes: '100' }],
  devices: [{ client: 'c1', flows: 2, up_bytes: '20', down_bytes: '200' }] };
const catalog = { services: [{ id: 1, name: 'Alpha', category: '办公' }, { id: 2, name: 'Beta', category: '办公' }] };
const inventory = { device_epoch: 'run', interface: 'br-lan', devices: [{ client: 'c1', ip: client, mac }] };
const agg = { up: '10', down: '100', flows: '1', first: hour + 60, last: hour + 65 };
const sample = { seq: '33', last: hour + 60, client, dst: '198.51.100.1', port: 443,
  sport: 55660, proto: 'tcp', id: 1, evidence: 'tls_sni', host: 'alpha.example' };
function totals(period, since, until, scope, ids, clients) {
  if (!until) until = hour + 3600;
  if (!since) since = until - (period === '7d' ? 168 : period === '24h' ? 24 : 1) * 3600;
  const services = scope === 'unknown' ? [{ ...agg, id: 0 }] : [{ ...agg, id: 1 }];
  if (scope === 'all') services.push({ ...agg, id: 0 });
  const total = services.length === 1 ? agg : { ...agg, up: '20', down: '200', flows: '2' };
  return { ok: true, epoch, period, since, until, scope, ids, clients,
    evicted: 1, capacity: 4096, buckets: 2, partial: true, covered_from: hour, covered_until: hour + 70,
    detail_from: hour + 55, detail_until: hour + 66, total, rows: [{ hour, ...total }],
    services_partial: false, clients_partial: false, clients_rank: [{ client, ...total }], services };
}
function events(period, since, until, scope, ids, clients, cursor) {
  const id = scope === 'unknown' ? 0 : 1;
  return { ok: true, epoch, period, since, until, scope, ids, clients,
    evicted: 1, capacity: 1024, total: 33, partial: true, covered_from: hour, covered_until: hour + 70,
    rows: Array.from({ length: cursor ? 1 : 32 }, (_, i) => ({ ...sample, id, seq: String(cursor ? 1 : 33 - i) })),
    gap: !!cursor, next: cursor ? '' : 'v123-42-1:1' };
}
const req = ['hours', hour, hour + 3600, 'known', '1', client];
const summary = totals(...req), visits = events(...req, '');
const context = { type: 'device', addresses: new Set([client]), range: [hour, hour + 3600],
  drill: { type: 'service', id: 1 } };
assert.ok(model.historyResult(summary, summary, status));
assert.ok(model.visitsResult(visits, summary, status, context, catalog));
for (const change of [{ epoch: 'new' }, { scope: 'all' }, { clients: '' }, { ids: '' },
  { services: [{ ...agg, id: 2 }] }, { rows: [{ ...agg, hour: hour + 3600 }] },
  { clients_rank: [{ ...agg, client: '192.0.2.9' }] }, { total: { ...agg, up: '-1' } },
  { covered_from: hour - 1 }, { partial: 'true' }, { until: hour + 7200 }])
  assert.equal(model.historyResult({ ...summary, ...change }, summary, status), false);
for (const change of [{ id: 0 }, { id: 2 }, { client: '192.0.2.9' }, { last: hour - 1 },
  { last: hour + 3600 }, { seq: '32' }, { evidence: 'endpoint' }, { host: '' }])
  assert.equal(model.visitsResult({ ...visits, rows: [{ ...sample, ...change }, ...visits.rows.slice(1)] },
    summary, status, context, catalog), false);
assert.throws(() => model.pageFilters('all', '', { ...context, addresses: new Set() }, catalog));
assert.throws(() => model.pageFilters('all', '', { type: 'category', category: '办公',
  drill: { type: 'service', id: 9 } }, catalog));
assert.deepEqual(model.pageFilters('all', 'x', context, catalog), ['known', '1', client, 'x', hour, hour + 3600]);
async function run(canWrite) {
  const calls = [], live = { ...status };
  const root = { classList: { add() {} }, addEventListener() {}, querySelector() { return null; },
    querySelectorAll() { return []; } };
  const ctx = vm.createContext({ FlowLoomModel: model, document: {}, setTimeout() { return 1; },
    clearTimeout() {}, setInterval() { return 1; }, clearInterval() {} });
  ctx.window = ctx;
  vm.runInContext(render, ctx);
  const api = {
    status() { return { ...live }; }, devices() { return inventory; }, catalog() { return catalog; },
    history(...args) { calls.push(['history', ...args]); return totals(...args); },
    visits(...args) { calls.push(['visits', ...args]); return events(...args); },
    records_page(...args) {
      calls.push(['records_page', ...args]);
      return { ok: true, epoch, total: 2, capacity: 256, next: '', evicted: 0, gap: false,
        rows: [{ ...sample, id: args[2] === 'unknown' ? 0 : 1 }] };
    }
  };
  const app = ctx.FlowLoomUI.mount(root, api, { page: 'overview', canWrite, url: x => '#' + x })._flowloom;
  await new Promise(resolve => setImmediate(resolve));
  await app.action('share-apps');
  assert.match(app.overview(), /应用流量占比/);
  await app.openAccess('device', mac);
  if (!canWrite) {
    assert.deepEqual(calls, []);
    assert.equal(app.state.detailContext, null);
    return;
  }
  const c = app.state.detailContext;
  assert.equal(c.phase, 'ready');
  assert.deepEqual(calls[0], ['history', '24h', 0, 0, 'all', '', client]);
  assert.deepEqual(calls[1], ['visits', 'hours', hour - 23 * 3600, hour + 3600, 'all', '', client, '']);
  assert.deepEqual(calls[2], ['records_page', '', 32, 'all', '', client, '', hour - 23 * 3600, hour + 3600]);
  assert.match(app.accessPanel(), /部分历史.*域名访问历史.*alpha\.example/);
  await app.action('history-more');
  assert.match(app.accessPanel(), /翻页期间有记录被覆盖/);
  assert.equal(c.visits.index, 1);
  await app.action('history-prev');
  assert.equal(c.visits.index, 0);
  await app.action('history-categories');
  assert.match(app.accessPanel(), /category:办公/);
  await app.historyDrill(c, 'category:办公');
  assert.deepEqual(calls.at(-3).slice(4), ['known', '1,2', client]);
  await app.historyDrill(c, 'id:1');
  await app.readHistory(c, '7d');
  assert.deepEqual(calls.at(-3), ['history', '7d', 0, 0, 'known', '1', client]);
  await app.readHistory(c, 'hours', hour);
  assert.deepEqual(calls.at(-3), ['history', ...req]);
  await app.historyDrill(c, 'back');
  assert.equal(c.drill.type, 'category');
  await app.historyDrill(c, 'back');
  await app.historyDrill(c, 'id:0');
  await app.readHistory(c, 'today');
  assert.deepEqual(calls.at(-3), ['history', 'today', 0, 0, 'unknown', '', client]);
  live.detail_left = 0;
  await app.checkAccess();
  assert.equal(c.history, null);
  assert.equal(c.visits, null);
  assert.doesNotMatch(app.accessPanel(), /alpha\.example/);
}
run(true).then(() => run(false)).then(() => console.log('History, drill-down, visit paging and revocation passed'))
  .catch(e => { console.error(e); process.exitCode = 1; });
