// SPDX-License-Identifier: GPL-2.0-only
// Test the production renderer and RPC boundaries without browser dependencies.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');
const source = fs.readFileSync(path.join(__dirname,
  '../htdocs/luci-static/resources/flowloom/render.js'), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function mount(page, canWrite = true) {
  const listeners = {}, elements = new Map(), writes = [], reads = [];
  const root = {
    classList: { add() {} },
    addEventListener(name, fn) { listeners[name] = fn; },
    querySelector(selector) { return elements.get(selector) || null; },
    querySelectorAll() { return []; },
    innerHTML: ''
  };
  const context = vm.createContext({
    FlowLoomModel: model,
    FlowLoomIcons: { bind() {}, app() { return '<span class="fl-app-icon">F</span>'; } },
    document: { activeElement: null },
    setInterval() { return 1; }, clearInterval() {},
    setTimeout() { return 1; }, clearTimeout() {}
  });
  context.window = context;
  vm.runInContext(source, context, { filename: 'render.js' });
  const current = { enabled: true, interface: 'br-lan', profile: 'large', mode: 'observe', learning: true, http: false };
  const api = {
    status() {
      reads.push('status');
      return { online: true, capabilities: {}, detail_left: 90, rules: { version: 3, count: 42 },
        gaps: [{ reason: 'udp_53', flows: 2 }, { reason: 'udp_443', flows: 20 }] };
    },
    interfaces() {
      reads.push('interfaces');
      return {
        eth0: { devtype: 'ethernet', type: 1, up: true },
        'br-lan': { bridge: true, type: 1, flags: { up: true } },
        lan1: { devtype: 'dsa', master: 'br-lan', flags: { up: false } },
        wlan1: { wireless: true, master: 'br-lan', type: 1 },
        'eth0.2': { type: 1 }, lo: { type: 772 },
        'pppoe-wan': { devtype: 'ppp' }, tailscale0: { devtype: 'tunnel' },
        tun0: { type: 1, flags: { pointtopoint: true } },
        '<invalid>': { type: 1 }, '-invalid': { type: 1 },
        '1234567890123456': { type: 1 }, '.': { type: 1 }, '..': { type: 1 }
      };
    },
    settings() { reads.push('settings'); return { ...current }; },
    policy() { reads.push('policy'); return { installed: false }; },
    catalog() {
      reads.push('catalog');
      return { services: [
        { id: 1002, name: '飞书', category: '办公', learnable: true },
        { id: 1001, name: 'GitHub', category: '开发者', learnable: false },
        { id: 2001, name: '<example>', category: 'DNS' }
      ] };
    },
    configure(...args) {
      writes.push(args);
      [current.enabled, current.interface, current.profile, current.mode, current.learning, current.http] = args;
      return { ok: true };
    }
  };
  function change(key, value) {
    listeners.change({ target: {
      matches: sel => sel === '[data-fl-setting]', getAttribute: () => key,
      type: typeof value === 'boolean' ? 'checkbox' : 'select-one', checked: value, value
    } });
  }
  const app = context.FlowLoomUI.mount(root, api, {
    canWrite, page, url: target => '/admin/flowloom/' + target
  })._flowloom;
  return { root, app, api, reads, writes, current, elements, listeners, change };
}

async function capture() {
  const { app, root, api, reads, writes, current, elements, change } = mount('capture');
  assert.match(root.innerHTML, /fl-skeleton/);
  assert.match(root.innerHTML, /data-fl-action="configure" disabled/);
  await flush();
  assert.deepEqual(reads, ['status', 'settings', 'interfaces', 'policy']);
  const page = root.innerHTML;
  assert.match(page, /<select data-fl-interface /);
  assert.doesNotMatch(page, /<input[^>]*data-fl-interface/);
  assert.match(page, /value="br-lan" selected>br-lan · 网桥/);
  assert.ok(page.indexOf('value="br-lan"') < page.indexOf('value="eth0"'));
  assert.match(page, /lan1 · 交换端口 · br-lan · 未启用/);
  assert.match(page, /wlan1 · 无线 · br-lan/);
  assert.match(page, /value="eth0.2"/);
  assert.doesNotMatch(page, /pppoe-wan|tailscale0|tun0|value="lo"|invalid|1234567890123456|value="\.{1,2}"/);
  assert.doesNotMatch(page, /data-fl-learning/);
  assert.match(page, /\/admin\/flowloom\/unknown/);
  assert.ok(app.expires > Date.now());
  await app.action('configure');
  assert.equal(writes.length, 0, 'an unchanged form must not restart the daemon');

  const save = {}, hint = {};
  elements.set('[data-fl-action="configure"]', save);
  elements.set('[data-fl-refreshing]', hint);
  change('interface', 'eth0');
  assert.equal(save.disabled, false);
  assert.match(hint.textContent, /未保存/);
  assert.equal(writes.length, 0, 'changing an interface must not apply anything');
  current.profile = 'tiny';
  const refreshing = app.action('refresh');
  assert.equal(save.disabled, true);
  await refreshing;
  assert.match(root.innerHTML, /value="eth0" selected/);
  assert.match(root.innerHTML, /value="tiny" selected/);
  app.action('reset-settings');
  assert.match(root.innerHTML, /value="br-lan" selected/);
  assert.match(root.innerHTML, /data-fl-action="configure" disabled/);

  change('http', true);
  change('mode', 'count');
  change('interface', 'lan1');
  assert.match(app.capture(), /data-fl-http[^>]*disabled/);
  const write = app.action('configure');
  assert.equal(save.disabled, true);
  await app.action('configure');
  await write;
  assert.deepEqual(writes, [[true, 'lan1', 'tiny', 'count', true, true]]);
  assert.deepEqual(Object.keys(app.captureDraft), []);
  assert.equal(app.saving, false);

  api.interfaces = () => Promise.reject(new Error('not available'));
  await app.action('refresh');
  assert.match(root.innerHTML, /value="lan1" selected>lan1 · 当前配置/);
  assert.match(root.innerHTML, /接口列表暂不可用/);
  assert.doesNotMatch(root.innerHTML, /value="br-lan"/);
  change('interface', 'bad device');
  const expires = app.expires;
  await app.action('configure');
  assert.equal(writes.length, 1);
  assert.equal(app.expires, expires);
  app.action('reset-settings');

  change('enabled', false);
  api.configure = () => Promise.reject(new Error('transport'));
  await app.action('configure');
  assert.equal(app.captureDraft.enabled, false);
  assert.match(root.innerHTML, /transport/);
  assert.equal(app.saving, false);
  const status = api.status;
  api.status = () => { throw new Error('offline'); };
  await app.refresh();
  assert.match(root.innerHTML, /读取失败/);
  assert.match(root.innerHTML, /data-fl-action="configure" disabled/);
  api.status = status;
  await app.refresh();
  assert.equal(app.captureDraft.enabled, false);
  assert.doesNotMatch(root.innerHTML, /读取失败/);
  app.destroy();

  const denied = mount('capture', false);
  await flush();
  assert.deepEqual(denied.reads, []);
  assert.doesNotMatch(denied.root.innerHTML, /data-fl-interface/);
  denied.app.destroy();
}

async function interfacesAndCapacity() {
  const { app, root, api, writes, current, change, listeners } = mount('capture');
  const topology = { max: 4, recommended: ['br-lan', 'br-iot'], warning: '', conflicts: [['br-lan', 'lan1']],
    devices: [
      { name: 'br-lan', role: 'lan', kind: 'bridge', up: true, members: ['lan1', 'lan2'] },
      { name: 'lan1', role: 'lan', kind: 'port', up: true },
      { name: 'br-iot', role: 'lan', kind: 'bridge', up: true },
      { name: 'wan0', role: 'wan', blocked: '外网接口' },
      { name: 'custom0', role: 'unknown' }, { name: 'lan2', role: 'lan', single_only: true },
      { name: 'lan3', role: 'lan', up: false }, { name: 'lan4', role: 'lan' }, { name: 'lan5', role: 'lan' }
    ] };
  const l0 = { recommended: 512, max: 1024, row_bytes: 384, available_kib: 64000, total_kib: 256000 };
  Object.assign(current, { interface_default: true, interface: '', detail_rows: 'auto', l0 });
  api.observerInterfaces = () => topology;
  api.status = () => ({ online: true, detail_left: 0, detail_capacity: 256 });
  api.policy = () => ({ installed: true });
  api.configure = (...args) => {
    writes.push(args);
    [current.enabled, current.interface, current.profile, current.mode, current.learning, current.http, current.detail_rows] = args;
    current.interface_default = false;
    return { ok: true };
  };
  const toggle = (value, checked) => listeners.change({ target: {
    matches: sel => sel === '[data-fl-observer]', value, checked
  } });
  await flush();
  await app.refresh();
  assert.match(root.innerHTML, /value="br-lan" checked/);
  assert.match(root.innerHTML, /value="br-iot" checked/);
  assert.match(root.innerHTML, /覆盖 lan1、lan2/);
  assert.match(root.innerHTML, /与 br-lan 冲突/);
  assert.match(root.innerHTML, /value="wan0" disabled/);
  assert.match(root.innerHTML, /外网接口/);
  assert.match(root.innerHTML, /value="custom0" disabled/);
  assert.match(root.innerHTML, /value="lan2" disabled/);
  assert.match(root.innerHTML, /data-fl-learning[^>]* disabled>/);
  assert.match(root.innerHTML, /自动 · 推荐 512 条/);
  assert.match(root.innerHTML, /512 条<\/b><span>计划容量/);
  assert.match(root.innerHTML, /192 KiB/);
  assert.doesNotMatch(root.innerHTML, /value="2048"/);
  assert.equal(writes.length, 0);
  toggle('br-iot', false);
  assert.match(app.capture(), /data-fl-learning[^>]* checked>/);
  toggle('br-iot', true);
  assert.deepEqual(Object.keys(app.captureDraft), []);
  for (const invalid of ['br-lan,lan1', 'br-lan,wan0', 'missing', 'custom0,br-lan', 'lan2,lan3',
    'br-lan,br-iot,lan3,lan4,lan5', 'br-iot,br-iot']) {
    change('interface', invalid);
    await app.action('configure');
    assert.equal(writes.length, 0, invalid);
  }
  app.action('reset-settings');
  toggle('lan3', true);
  toggle('lan4', true);
  assert.match(app.capture(), /value="lan5" disabled/);
  change('detail_rows', '2048');
  await app.action('configure');
  assert.equal(writes.length, 0);
  change('detail_rows', '1024');
  assert.match(app.capture(), /1,024 条<\/b><span>计划容量/);
  assert.match(app.capture(), /384 KiB/);
  await app.action('configure');
  assert.deepEqual(writes, [[true, 'br-lan,br-iot,lan3,lan4', 'large', 'observe', false, false, '1024']]);
  topology.recommended = ['br-lan'];
  l0.max = 512;
  api.status = () => ({ online: true, detail_left: 90, detail_capacity: 512,
    detail_count: 390, detail_error: 'reduced' });
  await app.refresh();
  assert.match(app.capture(), /4 \/ 4/);
  assert.match(app.capture(), /实际容量 · 已存 390/);
  assert.match(app.capture(), /降低实际容量/);
  assert.match(app.capture(), /1,024 条 · 受限/);
  api.observerInterfaces = () => { throw Error('Offline'); };
  await app.refresh();
  change('http', true);
  await app.action('configure');
  assert.equal(writes.length, 1);
  app.action('reset-settings');
  change('enabled', false);
  await app.action('configure');
  assert.equal(writes.at(-1)[0], false);
  assert.equal(writes.at(-1)[1], 'br-lan,br-iot,lan3,lan4');
  delete current.interface_default;
  current.interface = 'br-lan';
  api.observerInterfaces = () => ({ max: 1, legacy: true });
  await app.refresh();
  assert.match(app.capture(), /select data-fl-interface/);
  app.destroy();
}

async function rules() {
  const { app, root, reads, elements, listeners } = mount('rules', false);
  assert.match(root.innerHTML, /fl-skeleton/);
  await flush();
  assert.deepEqual(reads, ['status', 'catalog']);
  assert.match(root.innerHTML, /3 \/ 3 项/);
  assert.match(root.innerHTML, /&lt;example&gt;/);
  assert.ok(root.innerHTML.indexOf('UDP 443') < root.innerHTML.indexOf('UDP 53'));
  const list = {}, count = {};
  elements.set('[data-fl-rule-catalog]', list);
  elements.set('[data-fl-rule-count]', count);
  function search(value) {
    listeners.input({ target: { matches: sel => sel === '[data-fl-rule-search]', value } });
  }
  search('github');
  assert.match(list.innerHTML, /GitHub/);
  assert.match(list.innerHTML, /fl-app-icon/);
  assert.doesNotMatch(list.innerHTML, /飞书/);
  assert.equal(count.textContent, '1 / 3 项');
  search('#2001');
  assert.match(list.innerHTML, /&lt;example&gt;/);
  search('');
  listeners.change({ target: { matches: sel => sel === '[data-fl-rule-category]', value: '办公' } });
  assert.match(list.innerHTML, /飞书/);
  assert.doesNotMatch(list.innerHTML, /GitHub/);
  list.scrollTop = 120;
  await app.refresh();
  assert.equal(list.scrollTop, 120);
  assert.deepEqual(reads, ['status', 'catalog', 'status']);
  assert.match(root.innerHTML, /value="办公" selected/);
  search('github');
  assert.equal(count.textContent, '0 / 3 项');
  assert.match(list.innerHTML, /没有符合条件/);
  app.destroy();
}

(async () => {
  await capture();
  await interfacesAndCapacity();
  await rules();
  console.log('Rules diagnostics, search, interface picker, form state, permissions and refresh passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
