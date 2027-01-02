// SPDX-License-Identifier: GPL-2.0-only
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const render = fs.readFileSync(path.join(root, 'htdocs/luci-static/resources/flowloom/render.js'), 'utf8');
const vm = require('node:vm');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');
const acl = JSON.parse(fs.readFileSync(path.join(root, 'root/usr/share/rpcd/acl.d/luci-app-flowloom.json'), 'utf8'))['luci-app-flowloom'];
assert.ok(acl.write.ubus.flowloom.includes('http_diag'));
assert.ok(acl.write.ubus.flowloom.includes('http_samples'));
assert.ok(!acl.read.ubus.flowloom.includes('http_diag'));
assert.ok(!acl.read.ubus.flowloom.includes('http_samples'));

const flush = () => new Promise(resolve => setImmediate(resolve));
const row = { host: 'mirror.example.test', last: 1700000000, method: 'HEAD', depth: 32, ext: 'm3u8',
  port: 80, dst: '192.0.2.10', client: '192.0.2.11', sport: 41234, id: 0, name: '<unsafe>', ifindex: 5 };
const off = { available: true, epoch: '', count: 0, capacity: 64, left: 0 };
const live = { ...off, epoch: '123-45', count: 1, left: 300 };
const sample = { ok: true, epoch: live.epoch, capacity: 64, rows: [row], left: 299 };
async function mount(diag = off, canWrite = true, page = 'capture') {
  let now = 0;
  const listeners = {}, events = {}, timers = new Map(), calls = [], panel = {};
  const watch = { addEventListener(k, fn) { events[k] = fn; }, removeEventListener(k) { delete events[k]; } };
  const node = {
    classList: { add() {} }, addEventListener(k, fn) { listeners[k] = fn; },
    querySelector(s) { return s === '[data-fl-http-panel]' ? panel : null; },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({ ...watch, document: { ...watch }, FlowLoomModel: model,
    Date: class extends Date { static now() { return now; } },
    setInterval() { return 1; }, clearInterval() {},
    setTimeout(fn, delay) { timers.set(fn, now + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  context.window = context;
  vm.runInContext(render, context);
  const api = {
    diag,
    status() { return { online: true, mode: 'observe', detail_left: 0, http_diag: this.diag }; },
    settings() { return { enabled: true, http: true, mode: 'observe', interface: 'br-lan' }; },
    http_diag(seconds) { calls.push(seconds); return { ok: true }; },
    http_samples() { calls.push('read'); return sample; }
  };
  const app = context.FlowLoomUI.mount(node, api, { page, canWrite, url: name => '#' + name })._flowloom;
  await flush();
  return { app, node, api, calls, panel, timers,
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
  const h = await mount(), { app, api, calls, panel } = h;
  assert.match(h.node.innerHTML, /仅限明文 · TCP\/80/);
  assert.match(app.httpPanel(), /已关闭/);
  await app.action('http-read');
  await app.pollCapture();
  assert.deepEqual(calls, []);
  await app.action('http-start');
  await app.action('http-start');
  assert.deepEqual(calls, [300]);
  assert.match(panel.innerHTML, /等待核心确认/);
  assert.doesNotMatch(panel.innerHTML, /诊断中/);
  api.diag = live;
  await h.advance(700);
  assert.match(panel.innerHTML, /诊断中/);
  assert.match(panel.innerHTML, /5:00 · 1 \/ 64/);
  await app.pollCapture();
  assert.deepEqual(calls, [300]);
  await app.action('http-read');
  assert.match(panel.innerHTML, /HEAD mirror.example.test/);
  assert.match(panel.innerHTML, /32\+ 层 · \.m3u8 · &lt;unsafe&gt;/);
  assert.doesNotMatch(panel.innerHTML, /<unsafe>/);
  await app.pollCapture();
  await app.refresh();
  assert.deepEqual(calls, [300, 'read']);
  h.visibility(true);
  assert.doesNotMatch(panel.innerHTML, /mirror.example.test/);
  assert.ok(!app.http.rows);
  await app.action('http-read');
  h.visibility(false);
  await flush();
  assert.deepEqual(calls, [300, 'read']);
  assert.ok(!app.http.rows);
  await app.action('http-read');
  await app.action('http-hide');
  assert.ok(!app.http.rows);
  await app.action('http-read');
  api.diag = off;
  await app.action('http-stop');
  assert.equal(calls.at(-1), 0);
  assert.match(panel.innerHTML, /已关闭/);
  assert.ok(!app.http.rows);
  await app.action('http-start');
  for (let i = 0; i < 3; i++) await h.advance(700);
  assert.match(panel.innerHTML, /尚未确认/);
  assert.doesNotMatch(panel.innerHTML, /诊断中/);
  app.destroy();
  const denied = await mount(live, false);
  for (const op of ['read', 'start', 'stop']) await denied.app.action('http-' + op);
  assert.deepEqual(denied.calls, []);
  assert.doesNotMatch(denied.node.innerHTML, /HTTP 诊断/);
  denied.app.destroy();

  for (const op of ['expiry', 'stop', 'hide', 'revoke', 'restart', 'destroy', 'tab']) {
    const test = await mount(live, true, op === 'tab' ? null : 'capture');
    if (op === 'tab') { test.tab('capture'); await flush(); }
    let resolve;
    test.api.http_samples = () => new Promise(done => { resolve = done; });
    const read = test.app.action('http-read');
    assert.ok(resolve);
    if (op === 'expiry') await test.advance(300001);
    if (op === 'stop') { test.api.diag = off; await test.app.action('http-stop'); }
    if (op === 'hide') test.visibility(true);
    if (op === 'revoke') test.app.canWrite = false;
    if (op === 'restart') { test.api.diag = { ...live, epoch: '456-78' }; await test.app.pollCapture(); }
    if (op === 'destroy') test.app.destroy();
    if (op === 'tab') test.tab('rules');
    resolve(sample);
    await read;
    assert.ok(!test.app.http.rows, op);
    assert.doesNotMatch(test.panel.innerHTML, /mirror.example.test/, op);
    test.app.destroy();
    assert.equal(test.timers.size, 0);
  }
  for (const bad of [{ epoch: 'another' }, { left: 0 }, { capacity: 512 }, { rows: Array(65).fill(row) }]) {
    const test = await mount(live);
    test.api.http_samples = () => ({ ...sample, ...bad });
    await test.app.action('http-read');
    assert.ok(!test.app.http.rows);
    assert.doesNotMatch(test.panel.innerHTML, /mirror.example.test/);
    test.app.destroy();
  }
  const expires = await mount(live);
  await expires.app.action('http-read');
  assert.ok(expires.app.http.rows);
  await expires.advance(299000);
  assert.ok(!expires.app.http.rows);
  assert.doesNotMatch(expires.panel.innerHTML, /mirror.example.test/);
  expires.app.destroy();
  console.log('HTTP diagnostic ACL, explicit reads, confirmation, expiry and stale replies passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
