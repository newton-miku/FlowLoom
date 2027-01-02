// SPDX-License-Identifier: GPL-2.0-only
// Exercise only synthetic bytes. The real signature verifier lives on OpenWrt.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const M = require('../htdocs/luci-static/resources/flowloom/model.js');
const source = fs.readFileSync(path.join(__dirname, '../htdocs/luci-static/resources/flowloom/render.js'), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const image = Buffer.alloc(16400);
image.write('FLR1');
for (const [at, value] of [[4, 1], [8, image.length], [16, 2], [20, 1], [24, 4], [52, 7]])
  image.writeUInt32LE(value, at);
const manifest = 'FLOWLOOM-FLR1 7 ' + image.length + ' 2 5 ' + hash(image) + '\n';
const bundle = Buffer.concat([Buffer.from(manifest + 'untrusted comment: test\nsynthetic\n'), image]);
const meta = { version: 7, services: 2, count: 5, bytes: image.length, sha256: hash(image) };
const file = { name: 'flowloom.flb', size: bundle.length, arrayBuffer: async () => bundle };
const confirmAction = /data-fl-action="rule-install"/;
const change = (data, at, value) => { const c = Buffer.from(data); c[at] = value; return c; };
async function mount(options = {}) {
  const timers = new Map(), calls = [], events = {}, updates = [], confirmations = [];
  let now = 5000;
  const root = { classList: { add() {} }, addEventListener(k, fn) { events[k] = fn; },
    querySelector() { return null; }, querySelectorAll() { return []; } };
  const context = vm.createContext({
    FlowLoomModel: M, document: {}, crypto: options.crypto || { getRandomValues: arr => crypto.randomFillSync(arr) },
    Date: class extends Date { static now() { return now; } },
    confirm(question) { confirmations.push(question); return options.confirm !== false; },
    setTimeout(fn, delay) { timers.set(fn, now + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); }, setInterval() { return 1; }, clearInterval() {}
  });
  context.window = context;
  vm.runInContext(source, context);
  const info = { supported: true, upload_supported: !options.legacy, busy: false,
    version: 6, source: 'builtin', result: 'idle', auto: false };
  const api = {
    status() { return { online: true, rules: { version: info.version, count: 5 } }; },
    catalog() { return { services: [] }; },
    rule_status() { return { ...info }; },
    rule_update(action) { updates.push(action); return { ok: true }; },
    async rule_upload(session, offset, size, data) {
      calls.push([session, offset, size, data]);
      if (options.reply) return options.reply();
      const next = offset + data.length / 2;
      if (next === size) {
        info.action = data ? 'upload' : 'install';
        info.result = 'success';
        if (data) info.upload = { ...meta, session, left: 60, expires_at: 1234567890, ...options.preview };
        else { delete info.upload; info.source = 'external'; info.version = 7; }
        if (options.busy) { info.busy = true; info.result = 'running'; }
      }
      return { ok: true, next, submitted: next === size };
    }
  };
  const app = context.FlowLoomUI.mount(root, api, { page: 'rules', canWrite: !options.readonly })._flowloom;
  await flush();
  const action = name => app.action('rule-' + name);
  return { root, app, calls, info, updates, api, confirmations, action,
    async select(override) {
      const input = { files: [{ ...file, ...override }], value: 'fakepath',
        matches: css => css === '[data-fl-rule-upload]' };
      events.change({ target: input });
      assert.equal(input.value, '');
      await flush();
    },
    async advance(ms) {
      now += ms;
      for (const [fn, t] of [...timers]) if (now >= t) {
        timers.delete(fn);
        await fn();
        await flush();
      }
    }
  };
}
async function main() {
  assert.equal(M.ruleBundleMax, 1049344);
  assert.equal(M.ruleChunk, 8192);
  for (const length of [0, 1, 55, 56, 63, 64, 65, 1024, M.ruleBundleMax]) {
    const bytes = Buffer.alloc(length, 0xa5);
    assert.equal(M.sha256Hex(bytes), hash(bytes), 'HTTP SHA-256 fallback at ' + length + ' bytes');
  }
  assert.deepEqual(M.ruleBundle(bundle), meta);
  const start = bundle.length - image.length;
  for (const bad of [bundle.subarray(0, -1), image, change(bundle, 0, 0), change(bundle, start, 0),
    change(bundle, start + 8, 0), change(bundle, start + 16, 0), change(bundle, start + 52, 0)])
    assert.equal(M.ruleBundle(bad), null);
  const h = await mount({ busy: true });
  assert.match(h.root.innerHTML, /accept="\.flb"/);
  await h.select({ name: '<unsafe>.flb' });
  assert.match(h.root.innerHTML, /&lt;unsafe&gt;\.flb/);
  assert.doesNotMatch(h.root.innerHTML, /<unsafe>/);
  assert.ok(h.root.innerHTML.includes('整包 SHA-256 <code>' + hash(bundle) + '</code>'));
  await h.action('check');
  await h.action('install');
  assert.equal(h.calls.length + h.updates.length, 0);
  const first = h.action('upload');
  await h.action('upload');
  await first;
  assert.equal(h.calls.length, 3);
  const session = h.calls[0][0];
  assert.match(session, /^[0-9a-f]{32}$/);
  h.calls.forEach(([id, offset, size, data], i) => {
    assert.equal(id, session);
    assert.equal(offset, i * M.ruleChunk);
    assert.equal(size, bundle.length);
    assert.ok(data === bundle.subarray(offset, offset + M.ruleChunk).toString('hex'));
  });
  assert.equal(h.app.ruleUpload.bytes, null);
  assert.doesNotMatch(h.root.innerHTML, confirmAction);
  await h.action('install');
  assert.equal(h.calls.length, 3);
  Object.assign(h.info, { busy: false, result: 'success' });
  await h.advance(2000);
  assert.match(h.root.innerHTML, confirmAction);
  assert.match(h.root.innerHTML, /FLR1 · v7 · 2 项服务 · 5 条规则/);
  assert.ok(h.root.innerHTML.includes(meta.sha256));
  assert.match(h.root.innerHTML, /签名有效，服务目录兼容/);
  assert.doesNotMatch(h.root.innerHTML, /<unsafe>/);
  await h.action('install');
  await h.action('install');
  assert.equal(h.confirmations.length, 1);
  assert.match(h.confirmations[0], /DNS、策略路由或硬件卸载/);
  assert.equal(h.calls.length, 4);
  assert.deepEqual(h.calls[3], [session, bundle.length, bundle.length, '']);
  Object.assign(h.info, { busy: false, result: 'success' });
  await h.advance(2000);
  assert.equal(h.app.ruleUpload.phase, 'idle');
  assert.equal(h.app.ruleInfo.version, 7);
  await h.action('check');
  assert.deepEqual(h.updates, ['check']);
  assert.doesNotMatch(h.root.innerHTML, confirmAction);

  for (const options of [{ readonly: true }, { legacy: true }]) {
    const test = await mount(options);
    assert.doesNotMatch(test.root.innerHTML, /data-fl-rule-upload/);
    await test.select();
    await test.action('upload');
    assert.equal(test.calls.length, 0);
  }
  for (const bad of [{ name: 'bad.flr' }, { size: 0 }, { size: M.ruleBundleMax + 1 },
    { arrayBuffer: () => image }, { arrayBuffer: () => Promise.reject(new Error('sensitive')) }]) {
    const test = await mount();
    await test.select(bad);
    assert.equal(test.app.ruleUpload.phase, 'error');
    assert.ok(!test.app.ruleUpload.bytes);
    assert.doesNotMatch(test.root.innerHTML, /sensitive/);
    await test.action('upload');
    assert.equal(test.calls.length, 0);
  }
  for (const preview of [{ left: 0 }, { left: 301 }, { services: 3 }, { count: 6 }, { version: 8 },
    { bytes: 1 }, { session: 'f'.repeat(32) }, { sha256: 'f'.repeat(64) }]) {
    const test = await mount({ preview });
    await test.select();
    await test.action('upload');
    assert.doesNotMatch(test.root.innerHTML, confirmAction);
    await test.action('install');
    assert.equal(test.calls.length, 3);
  }
  for (const reply of [() => ({ ok: false, message: '<bad>' }),
    () => ({ ok: true, submitted: true, next: M.ruleChunk }), () => ({ ok: true, submitted: false, next: 0 }),
    () => Promise.reject(new Error('sensitive'))]) {
    const test = await mount({ reply });
    await test.select();
    await test.action('upload');
    assert.equal(test.calls.length, 1);
    assert.equal(test.app.ruleUpload.phase, 'error');
    assert.ok(!test.app.ruleUpload.bytes);
    assert.doesNotMatch(test.root.innerHTML, /<bad>|sensitive/);
  }
  for (const mode of ['cancel', 'decline', 'expire', 'replaced', 'lost', 'destroy']) {
    const test = await mount({ confirm: mode !== 'decline' });
    test.info.message = '规则包预检通过，请确认安装';
    await test.select();
    await test.action('upload');
    assert.match(test.root.innerHTML, confirmAction);
    if (mode === 'cancel') await test.action('cancel');
    if (mode === 'decline') await test.action('install');
    if (mode === 'expire') await test.advance(61000);
    if (mode === 'lost') test.app.canWrite = false;
    if (mode === 'destroy') test.app.destroy();
    if (mode === 'replaced') { test.info.upload = null; await test.app.refresh(true); }
    await test.action('install');
    assert.equal(test.calls.length, 3, mode);
    assert.doesNotMatch(test.root.innerHTML, confirmAction);
    if (mode !== 'destroy') assert.doesNotMatch(test.root.innerHTML, /请确认安装/);
  }
  let release;
  const late = await mount({ reply: () => new Promise(resolve => { release = resolve; }) });
  await late.select();
  const request = late.action('upload');
  late.app.canWrite = false;
  release({ ok: true, submitted: false, next: M.ruleChunk });
  await request;
  assert.equal(late.calls.length, 1);
  assert.ok(!late.app.ruleUpload.bytes);
  assert.doesNotMatch(late.root.innerHTML, /flowloom\.flb|data-fl-rule-upload/);
  const secure = await mount({ crypto: { subtle: { digest: (_, data) => crypto.createHash('sha256').update(data).digest() } } });
  await secure.select();
  assert.ok(secure.root.innerHTML.includes(hash(bundle)));
  console.log('Signed rule upload UI, chunk boundaries, preflight, confirmation and expiry passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
