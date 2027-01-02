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
  return { root, app, api, reads, writes, current, elements, listeners, change, context };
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

async function largeCatalogue() {
  const { app, elements, listeners, reads, writes } = mount('rules', false);
  await flush();
  const { services } = JSON.parse(fs.readFileSync(path.join(__dirname, '../../engine/rules/services.json')));
  const list = {}, count = {}, pager = {};
  elements.set('[data-fl-rule-catalog]', list);
  elements.set('[data-fl-rule-count]', count);
  elements.set('[data-fl-rule-pager]', pager);
  const change = (which, value) => listeners.change({ target: {
    matches: selector => selector === '[data-fl-rule-' + which + ']', value } });
  const search = value => listeners.input({ target: {
    matches: selector => selector === '[data-fl-rule-search]', value } });
  app.state.catalog = { services };
  const pages = Math.ceil(services.length / 48);
  assert.ok(services.length >= 1323);
  const seen = new Set();
  search('');
  for (let index = 0; index < pages; ++index) {
    assert.equal(app.rulePage, index);
    const ids = [...list.innerHTML.matchAll(/ · #(\d+)<\/small>/g)].map(m => Number(m[1]));
    assert.equal(ids.length, Math.min(48, services.length - index * 48));
    for (const id of ids) seen.add(id);
    app.action('rule-next');
  }
  assert.deepEqual(seen, new Set(services.map(s => s.id)));
  assert.equal(app.rulePage, pages - 1);
  assert.match(pager.innerHTML, /rule-next" disabled/);
  app.action('rule-prev');
  assert.equal(app.rulePage, pages - 2);
  change('page', '1');
  assert.equal(app.rulePage, 1);
  search('#4378');
  assert.equal(app.rulePage, 0);
  assert.match(list.innerHTML, /NordLayer/);
  assert.equal(pager.innerHTML, '');
  search('');
  change('page', '20');
  change('category', '游戏');
  assert.equal(app.rulePage, 0);
  search('ubisoft');
  assert.match(list.innerHTML, /育碧 Ubisoft Connect/);
  assert.deepEqual(reads, ['status', 'catalog']);
  assert.deepEqual(writes, []);
  const ids = services.map(x => x.id);
  const all = model.pageFilters('all', '', { type: 'otherApps', ids }, { services });
  assert.equal(all[1].split(',').length, services.length);
  assert.throws(() => model.pageFilters('all', '', { type: 'otherApps',
    ids: Array.from({ length: 2049 }, (_, i) => i + 1) }, { services }));
  app.destroy();
}

async function ruleUpdates() {
  const { app, api, root, reads, context } = mount('rules');
  const progress = [], tasks = new Set(), updates = [], prompts = [];
  const current = { supported: true, source: 'builtin', version: 3, count: 42, bytes: 4096,
    busy: false, available: false, auto: false, auto_running: false, message: '' };
  api.rule_status = () => {
    reads.push('rule_status');
    return { ...current };
  };
  api.rule_update = name => {
    updates.push(name);
    return new Promise(resolve => progress.push(resolve));
  };
  Object.assign(context, {
    setTimeout(fn, delay) { assert.equal(delay, 1800); tasks.add(fn); return fn; },
    clearTimeout(fn) { tasks.delete(fn); },
    confirm(text) { prompts.push(text); return false; }
  });
  await flush();
  assert.deepEqual(reads, ['status', 'catalog', 'rule_status']);
  assert.match(root.innerHTML, /内置 v3/);
  assert.match(root.innerHTML, /data-fl-action="rule-apply" disabled/);
  assert.match(root.innerHTML, /data-fl-action="rule-restore" disabled/);
  await app.refresh();
  assert.deepEqual(reads.slice(3), ['status'], 'ordinary polls should reuse the catalogue and update status');
  await app.action('rule-apply');
  await app.action('rule-auto_on');
  await app.action('rule-restore');
  await app.action('rule-unknown');
  assert.equal(prompts.length, 1, 'consistent built-in state must not prompt for a redundant restore');
  assert.deepEqual(updates, []);
  const submitted = app.action('rule-check');
  await app.action('rule-check');
  assert.deepEqual(updates, ['check'], 'duplicate submit');
  assert.match(root.innerHTML, /正在检查更新/);
  Object.assign(current, { busy: true, action: 'check' });
  progress.shift()({ ok: true });
  await submitted;
  assert.equal(tasks.size, 1);
  async function tick() {
    const fn = tasks.values().next().value;
    tasks.delete(fn);
    return fn();
  }
  reads.length = 0;
  await tick();
  assert.deepEqual(reads, ['rule_status']);
  await app.action('rule-check');
  assert.deepEqual(updates, ['check'], 'worker in progress');
  Object.assign(current, { busy: false, available: true, remote_version: 4,
    remote_bytes: 54321, remote_count: 81, checked_at: 12345678 });
  await tick();
  assert.equal(tasks.size, 0);
  assert.deepEqual(reads.slice(-3), ['status', 'catalog', 'rule_status']);
  assert.match(root.innerHTML, /远端 v4/);
  assert.match(root.innerHTML, /data-fl-action="rule-apply">/);
  for (const name of ['apply', 'auto_on', 'auto_off', 'restore']) {
    context.confirm = () => true;
    const next = app.action('rule-' + name);
    assert.equal(updates.at(-1), name);
    if (name === 'apply') Object.assign(current, { source: 'external', available: false });
    if (name.startsWith('auto_')) current.auto = name === 'auto_on';
    progress.shift()({ ok: true });
    await next;
    if (name === 'auto_on') assert.match(root.innerHTML, /定时任务未运行/);
  }
  const failed = app.action('rule-check');
  progress.shift()({ ok: false, message: '<unsafe>' });
  await failed;
  assert.match(root.innerHTML, /&lt;unsafe&gt;/);
  assert.doesNotMatch(root.innerHTML, /<unsafe>/);
  current.busy = true;
  await app.action('refresh');
  assert.equal(tasks.size, 1);
  app.canWrite = false;
  assert.equal(tasks.size, 0);
  assert.doesNotMatch(root.innerHTML, /data-fl-action="rule-/);
  app.destroy();

  const readonly = mount('rules', false);
  current.busy = false;
  readonly.api.rule_status = api.rule_status;
  readonly.api.rule_update = () => assert.fail('read-only update');
  await flush();
  assert.doesNotMatch(readonly.root.innerHTML, /data-fl-action="rule-/);
  await readonly.app.action('rule-check');
  readonly.api.rule_status = () => { throw Error('old rpcd'); };
  await readonly.app.action('refresh');
  assert.match(readonly.root.innerHTML, /无法获取更新状态/);
  assert.match(readonly.root.innerHTML, /GitHub/);
  assert.ok(!readonly.app.failed);
  readonly.app.destroy();
}

async function ruleRecovery() {
  for (const runtime of [{ version: 4, reload_error: '' }, { version: 3, reload_error: 'invalid_image' }]) {
    for (const canWrite of [true, false]) {
      const { app, api, root, context } = mount('rules', canWrite);
      const calls = [];
      let active = runtime;
      api.status = () => ({ online: true, rules: active });
      api.rule_status = () => ({ supported: true, source: 'builtin', version: 3, auto: false, result: 'idle' });
      context.confirm = () => { calls.push('confirm'); return true; };
      api.rule_update = action => {
        calls.push(action);
        active = { version: 3, reload_error: '' };
        return { ok: true };
      };
      await flush();
      await app.action('refresh');
      assert.match(root.innerHTML, runtime.reload_error ? /重新加载规则失败/ : /正在使用 v4，与本地所选 v3 不一致/);
      if (canWrite) {
        assert.match(root.innerHTML, /data-fl-action="rule-restore">/);
        assert.match(root.innerHTML, /可尝试恢复内置规则/);
      } else {
        assert.doesNotMatch(root.innerHTML, /data-fl-action="rule-restore"|可尝试恢复内置规则/);
      }
      await app.action('rule-restore');
      if (canWrite) {
        assert.match(root.innerHTML, /data-fl-action="rule-restore" disabled/);
        assert.doesNotMatch(root.innerHTML, /重新加载规则失败|与本地所选|可尝试恢复内置规则/);
        await app.action('rule-restore');
      }
      assert.deepEqual(calls, canWrite ? ['confirm', 'restore'] : []);
      app.destroy();
    }
  }
}

async function dnsAndWan() {
  const { app, root, api, reads } = mount('overview', false);
  const measured = { online: true, mode: 'observe', rules: { version: 3, count: 42 },
    services: [{ id: 1001, up_bytes: '40', down_bytes: '60', flows: 1 }],
    stats: { accounted_up_bytes: '100', accounted_down_bytes: '100',
      unknown_up_bytes: '60', unknown_down_bytes: '40' } };
  api.status = () => measured;
  api.wan_status = () => {
    reads.push('wan_status');
    return { supported: true, available: true, running: true,
      day: '2027-01-01', day_since_hm: '09:45', last_hm: '11:45', degraded: true, partial: true, gaps: 3,
      since: 100, day_since: 1000, since_hm: '17:42', since_up_bytes: '3145728', since_down_bytes: '3145728',
      up_bytes: '1048576', down_bytes: '1048576', ports: [
        { name: 'wan0', source: 'netdev', active: false, up_bytes: '1048576', down_bytes: '1048576' }
      ] };
  };
  await flush();
  await app.action('refresh');
  assert.match(root.innerHTML, /200 B/);
  assert.match(root.innerHTML, /50\.0%/);
  assert.match(root.innerHTML, /今日 WAN 流量/);
  assert.match(root.innerHTML, /09:45 – 11:45/);
  assert.match(root.innerHTML, /2\.0 MiB/);
  assert.match(root.innerHTML, /非完整日 · 中断 3 次 · 计量降级/);
  assert.match(root.innerHTML, /wan0/);
  assert.match(root.innerHTML, /系统接口 · 当前未采样/);
  assert.match(root.innerHTML, /本次采样累计/);
  assert.match(root.innerHTML, /早于今日/);
  assert.doesNotMatch(root.innerHTML, /今日 17:42/);
  assert.match(root.innerHTML, /3\.0 MiB/);
  reads.length = 0;
  await app.refresh();
  assert.deepEqual(reads, []);
  api.wan_status = () => { throw Error('unknown method'); };
  await app.action('refresh');
  assert.ok(!app.failed);
  assert.match(root.innerHTML, /暂时无法读取/);
  assert.match(root.innerHTML, /50\.0%/);
  api.wan_status = () => ({ supported: true, available: false, up_bytes: '0', down_bytes: '0' });
  await app.action('refresh');
  assert.match(app.wanReference(), /等待有效样本/);
  assert.doesNotMatch(app.wanReference(), /0 B/);
  const dns = { enabled: true, window_ms: 3000, requests: 100, responses: 95, matched: 90,
    timeout: 5, ambiguous: 2, filtered: 1, malformed: 1, unmatched: 3 };
  const panel = app.dnsDiagnostics({ dns, mode: 'observe' });
  assert.match(panel, /DNS 可见性 · UDP\/53/);
  assert.match(panel, /窗口内未见应答<\/span><b>5/);
  assert.match(panel, /不代表解析失败/);
  assert.doesNotMatch(panel, /成功率|%/);
  assert.equal(app.dnsDiagnostics({}), '');
  assert.equal(app.dnsDiagnostics({ dns, mode: 'count' }), '');
  assert.equal(app.dnsDiagnostics({ dns: { enabled: false } }), '');
  app.destroy();
}

(async () => {
  await capture();
  await interfacesAndCapacity();
  await rules();
  await largeCatalogue();
  await ruleUpdates();
  await ruleRecovery();
  await dnsAndWan();
  console.log('Rules updates, permissions, DNS visibility, WAN reference, search, settings and refresh passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
