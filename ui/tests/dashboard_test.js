// SPDX-License-Identifier: GPL-2.0-only
// Dashboard is tested with a synthetic status snapshot. No network or LuCI is used.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');

const root = {
  classList: { add() {} },
  addEventListener() {},
  querySelectorAll() { return []; },
  querySelector() { return null; },
  set innerHTML(value) { this.html = value; }
};
const status = {
  online: true, age: 1, mode: 'observe', interface: 'br-lan', profile: 'small',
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
assert.deepEqual(traffic.categories.map(x => x.name), ['开发者', '办公', '未识别']);
assert.equal(model.rates(status).at(-1)[0], 0);

const html = app.overview();
for (const text of ['<h1>仪表盘</h1>', '已计量总流量', '实时流量',
  '流量分类', '应用流量排行', '设备流量排行', 'GitHub', '下载', '上传']) {
  assert.ok(html.includes(text), text);
}
assert.match(html, /<svg class="fl-chart"/);
assert.match(html, /--fl-bar:/);

status.mode = 'count';
const countHtml = app.overview();
assert.ok(countHtml.includes('仅计数模式，不采集应用分类'));
console.log('Dashboard traffic accounting, categories, rate chart and count mode passed');
