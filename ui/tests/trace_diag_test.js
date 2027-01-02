// SPDX-License-Identifier: GPL-2.0-only
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');
const render = fs.readFileSync(path.join(root, 'htdocs/luci-static/resources/flowloom/render.js'), 'utf8');
const acl = JSON.parse(fs.readFileSync(path.join(root, 'root/usr/share/rpcd/acl.d/luci-app-flowloom.json'), 'utf8'))['luci-app-flowloom'];
for (const method of ['trace_diag', 'trace_samples']) {
  assert.ok(acl.write.ubus.flowloom.includes(method));
  assert.ok(!acl.read.ubus.flowloom.includes(method));
}
const flush = () => new Promise(resolve => setImmediate(resolve));
const client = '192.0.2.7';
const off = { available: true, http_available: false, epoch: '', count: 0, capacity: 0, left: 0 };
const live = { ...off, http_available: true, epoch: '123-45', capacity: 256, left: 60, count: 17 };
const row = { seq: 17, last: 1700000000, client, dst: '192.0.2.8', sport: 41234, port: 80, proto: 'tcp',
  protocol: 'HTTP', host: 'mirror.example.test', summary: 'GET <unsafe>', detail: 'GET /[hidden]\n<secret>',
  truncated: false, redacted: true };
const udp = { ...row, seq: 1, dst: 'ff02::c', proto: 'udp', port: 1900, protocol: 'SSDP',
  host: '', summary: 'M-SEARCH', detail: 'ST=ssdp:all', redacted: false };
const sample = { ok: true, epoch: live.epoch, capacity: live.capacity, count: 17, left: 59, next: 2,
  mode: 'both', client, port: 0, http_capacity: 128, udp_capacity: 128, http_evicted: 2, udp_evicted: 1,
  udp_dequeued: 9, udp_limited: 2, udp_dropped: 1, udp_rejected: 2,
  rows: Array.from({ length: 16 }, (_, i) => ({ ...row, seq: 17 - i })) };
const second = { ...sample, next: 0, rows: [udp] };
async function mount(diag = off, canWrite = true, page = 'capture') {
  let now = 0;
  const listeners = {}, events = {}, timers = new Map(), calls = [], copies = [], panel = {};
  const watch = { addEventListener(k, fn) { events[k] = fn; }, removeEventListener(k) { delete events[k]; } };
  const copy = { closest() { return this.open; } };
  const node = {
    classList: { add() {} }, addEventListener(k, fn) { listeners[k] = fn; },
    querySelector(s) {
      if (s === '[data-fl-trace-panel]') return panel;
      if (s === '[data-fl-action="trace-copy-0"]') return copy;
      return null;
    },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({ ...watch, document: { ...watch }, FlowLoomModel: model,
    isSecureContext: true, navigator: { clipboard: { writeText(text) { copies.push(text); } } },
    Date: class extends Date { static now() { return now; } },
    setInterval() { return 1; }, clearInterval() {},
    setTimeout(fn, delay) { timers.set(fn, now + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  context.window = context;
  vm.runInContext(render, context);
  const api = {
    diag,
    status() { return { online: true, mode: 'observe', detail_left: 0, trace_diag: this.diag }; },
    settings() { return { enabled: true, http: this.diag.http_available, mode: 'observe', interface: 'br-lan' }; },
    trace_diag(...args) { calls.push(args); return { ok: true }; },
    trace_samples(...args) { calls.push(args); return args[1] ? second : sample; }
  };
  const app = context.FlowLoomUI.mount(node, api, { page, canWrite, url: name => '#' + name })._flowloom;
  await flush();
  return { app, node, api, calls, copies, copy, panel, timers,
    action: op => app.action('trace-' + op),
    stage: (field, value) => app.stageTrace({ getAttribute: k => k === 'data-fl-trace-input' ? field : '', value }),
    async advance(ms) {
      now += ms;
      for (const [fn, due] of timers) {
        if (due > now) continue;
        timers.delete(fn);
        fn();
        await flush();
      }
    },
    visibility(hidden) { context.document.hidden = hidden; events.visibilitychange({ type: 'visibilitychange' }); },
    tab(name) { listeners.click({ target: { closest: () => ({ getAttribute: () => name }) } }); }
  };
}
async function main() {
  for (const ip of ['0.0.0.0', '0.1.2.3', '224.0.0.1', '192.0.02.7', '192.0.2.7/32', '::', 'ff02::1',
    'fe80::1%br-lan', ':::1', '2001:db8::1\n', 'example.test', ''])
    assert.ok(!model.traceFilter('udp', ip, 0), ip);
  for (const ip of [client, '2001:db8::7', '::1', '::ffff:192.0.2.7'])
    assert.ok(model.traceFilter('http', ip, 0), ip);
  assert.equal(model.traceAddress('::ffff:192.0.2.7'), model.traceAddress('::ffff:c000:207'));
  for (const port of [0, 53, 123, 1024, 1900, 3478, 65535]) assert.ok(model.traceFilter('both', client, port));
  for (const port of [-1, 1, 80, 443, 853, 1194, 4433, 4500, 5349, 8443, 8853, 41641, 51820, 65536, 1234.5])
    assert.ok(!model.traceFilter('udp', client, port), String(port));
  assert.ok(!model.traceFilter('http', client, 80));
  assert.ok(!model.traceFilter('any', client, 0));
  for (const n of [32, 64, 128]) for (const mode of ['http', 'udp', 'both']) {
    const page = { ...second, mode, rows: mode === 'http' ? [row] : [udp], http_capacity: mode === 'udp' ? 0 : n,
      udp_capacity: mode === 'http' ? 0 : n, capacity: mode === 'both' ? 2 * n : n };
    assert.ok(model.tracePage(page, { ...live, capacity: page.capacity }, 0), mode + n);
  }
  for (const bad of [{ seq: 2 }, { client: '192.0.2.99' }, { dst: 'bad' }, { proto: 'tcp' }, { port: 853 },
    { protocol: 'QUIC' }, { redacted: 1 }, { detail: 'nul\0' }, { detail: 'a'.repeat(600) }])
    assert.ok(!model.tracePage({ ...second, rows: [{ ...udp, ...bad }] }, live, 2));
  for (const bad of [{ epoch: '456-78' }, { next: 7 }, { left: 0 }, { capacity: 512 }, { udp_rejected: -1 },
    { rows: [row, row] }, { rows: [...sample.rows, udp] }]) assert.ok(!model.tracePage({ ...sample, ...bad }, live, 0));
  assert.ok(!model.tracePage(sample, { ...live, filter: { mode: 'both', port: 0, client: '192.0.2.9' } }, 0));

  const h = await mount(), { app, api, calls, panel, action, stage } = h;
  assert.match(h.node.innerHTML, /明文诊断/);
  assert.equal(app.trace.mode, 'udp');
  stage('client', client);
  stage('port', '443');
  await action('start');
  assert.deepEqual(calls, []);
  stage('port', '3478');
  assert.ok(app.traceReady());
  stage('mode', 'both');
  assert.ok(!app.traceReady());
  api.diag = { ...off, http_available: true };
  await app.pollCapture();
  stage('mode', 'both');
  stage('device', client);
  await action('start');
  await action('start');
  assert.deepEqual(calls, [[60, 'both', client, 0]]);
  assert.match(panel.innerHTML, /等待核心确认/);
  api.diag = live;
  await h.advance(700);
  assert.match(panel.innerHTML, /诊断中/);
  await app.pollCapture();
  assert.equal(calls.length, 1);
  await action('read');
  assert.match(panel.innerHTML, /GET &lt;unsafe&gt;/);
  assert.match(panel.innerHTML, /队列丢弃 1/);
  assert.doesNotMatch(panel.innerHTML, /<secret>|<unsafe>/);
  await action('copy-0');
  assert.deepEqual(h.copies, []);
  h.copy.open = true;
  await action('copy-0');
  assert.deepEqual(h.copies, [row.detail]);
  panel.innerHTML = 'expanded';
  api.diag = { ...live, count: 92 };
  await app.pollCapture();
  assert.equal(panel.innerHTML, 'expanded');
  await action('next');
  assert.match(panel.innerHTML, /M-SEARCH/);
  await action('prev');
  await action('next');
  assert.deepEqual(calls.slice(1), [['', 0], [live.epoch, 2]]);
  await action('hide');
  assert.ok(!app.trace.pages);
  assert.doesNotMatch(panel.innerHTML, /M-SEARCH|192\.0\.2\.7/);
  await action('read');
  api.trace_samples = () => ({ ...second, rows: [] });
  await action('next');
  assert.match(panel.innerHTML, /更早的样本已被覆盖/);
  assert.match(panel.innerHTML, /mirror.example.test/);
  api.diag = off;
  await action('stop');
  assert.deepEqual(calls.at(-1), [0, '', '', 0]);
  assert.match(panel.innerHTML, /已关闭/);
  assert.ok(!app.trace.pages);
  app.destroy();
  const denied = await mount(live, false);
  for (const op of ['read', 'start', 'stop', 'copy-0']) await denied.action(op);
  assert.deepEqual(denied.calls, []);
  assert.doesNotMatch(denied.node.innerHTML, /明文诊断/);
  denied.app.destroy();

  for (const op of ['expiry', 'stop', 'hide', 'hidden', 'revoke', 'restart', 'destroy', 'tab']) {
    const test = await mount(live, true, op === 'tab' ? null : 'capture');
    if (op === 'tab') { test.tab('capture'); await flush(); }
    let resolve;
    test.api.trace_samples = () => new Promise(done => { resolve = done; });
    const read = test.action('read');
    assert.ok(resolve);
    if (op === 'expiry') { test.api.diag = off; await test.advance(60001); }
    if (op === 'stop') { test.api.diag = off; await test.action('stop'); }
    if (op === 'hide') await test.action('hide');
    if (op === 'hidden') test.visibility(true);
    if (op === 'revoke') test.app.canWrite = false;
    if (op === 'restart') { test.api.diag = { ...live, epoch: '456-78' }; await test.app.pollCapture(); }
    if (op === 'destroy') test.app.destroy();
    if (op === 'tab') test.tab('rules');
    resolve(sample);
    await read;
    assert.ok(!test.app.trace.pages, op);
    assert.doesNotMatch(test.panel.innerHTML, /mirror.example.test/, op);
    test.app.destroy();
    assert.equal(test.timers.size, 0);
  }
  const expires = await mount(live);
  await expires.action('read');
  assert.ok(expires.app.trace.pages);
  expires.api.diag = off;
  await expires.advance(59000);
  assert.ok(!expires.app.trace.pages);
  assert.doesNotMatch(expires.panel.innerHTML, /mirror.example.test/);
  assert.equal(expires.app.trace.epoch, '');
  expires.app.destroy();
  console.log('Trace diagnostics permissions, filters, paging, clipboard, expiry and stale replies passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
