// SPDX-License-Identifier: GPL-2.0-only
// Run the actual LuCI entry points with local files and a minimal DOM/rpc harness.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const contract = require('./contract.json');
const { services } = require('../../engine/rules/services.json');
const resources = path.join(__dirname, '../htdocs/luci-static/resources');
const makefile = fs.readFileSync(path.join(__dirname, '../../openwrt/Makefile'), 'utf8');
const release = makefile.match(/^PKG_RELEASE[ \t]*:=[ \t]*(\d+)[ \t]*\r?$/m);
assert.ok(release, 'Expected a numeric PKG_RELEASE in openwrt/Makefile');

function harness() {
  const requested = [], removed = [], declared = new Map(), called = [];
  let menuRenders = 0;
  const prefix = '/luci-static/resources/';
  const timers = new Set();
  let failNextModel = true;
  const L = {
    env: { resource_version: 'test&version' },
    resource(name) { return prefix + name; },
    hasViewPermission() { return false; }
  };
  const document = {
    createElement(tag) {
      return { tag, classList: { add() {} }, addEventListener() {}, remove() { removed.push(this); } };
    },
    head: {
      appendChild(el) {
        const url = el.href || el.src;
        assert.ok(url.startsWith(prefix));
        assert.ok(url.endsWith('?v=test%26version&flowloom=' + release[1]),
          'FlowLoom asset URL must match PKG_RELEASE ' + release[1] + ': ' + url);
        const file = url.slice(prefix.length).split('?')[0];
        requested.push(file);
        queueMicrotask(() => {
          if (failNextModel && file === 'flowloom/model.js') {
            failNextModel = false;
            el.onerror();
            return;
          }
          const source = read(file);
          if (el.tag === 'script') {
            if (file === 'flowloom/render.js') assert.ok(context.FlowLoomModel);
            vm.runInContext(source, context, { filename: file });
          } else {
            assert.equal(el.tag, 'link');
            assert.equal(el.rel, 'stylesheet');
          }
          el.onload();
        });
      }
    }
  };
  const rpc = {
    declare(definition) {
      const { object, method, params, reject } = definition;
      assert.ok(object === contract.rpc_object ||
        (object === 'luci-rpc' && method === 'getNetworkDevices'));
      assert.equal(reject, true);
      assert.ok(!declared.has(method));
      declared.set(method, Array.from(params));
      return () => { called.push(method);
        if (method === 'status') return { device_epoch: '1-1', devices: [{ client: 'device-001' }] };
        if (method === 'devices') return { device_epoch: '1-1', devices: [] };
        if (method === 'catalog') return { services: services.map(({ id, name, category, learnable }) =>
          ({ id, name, category, learnable })) };
        return {}; };
    }
  };
  const simpleClass = { extend(obj) { return obj; } };
  const context = vm.createContext({
    L, document, rpc, baseclass: simpleClass, view: simpleClass,
    setInterval(fn) { timers.add(fn); return fn; },
    clearInterval(fn) { timers.delete(fn); }
  });
  context.window = context;
  context.mwrtMenu = { rerender() { menuRenders++; return Promise.resolve(); } };
  function read(file) { return fs.readFileSync(path.join(resources, file), 'utf8'); }
  function loadModule(file) {
    return vm.runInContext('(function () {\n' + read(file) + '\n})()', context, { filename: file });
  }
  context.app = loadModule('flowloom/app.js');
  const view = loadModule('view/flowloom/index.js');
  return { L, view, requested, removed, declared, called, timers,
    get menuRenders() { return menuRenders; } };
}

async function main() {
  const harnessState = harness();
  const { L, view, requested, removed, declared, called, timers } = harnessState;
  const methods = [...contract.read, ...contract.write, 'getNetworkDevices'];
  assert.deepEqual([...declared.keys()].sort(), methods.sort());
  for (const method of methods) {
    const params = { configure: contract.configure_params, records_page: contract.records_page_params,
      history: contract.history_params, visits: contract.visits_params,
      rule_upload: contract.rule_upload_params,
      route: ['action', 'config'], detail: ['seconds'], http_diag: ['seconds'],
      trace_diag: contract.trace_diag_params, trace_samples: contract.trace_samples_params, rule_update: ['action'] };
    assert.deepEqual(declared.get(method), params[method] || [], method);
  }
  assert.equal(declared.get('getNetworkDevices').length, 0);
  const first = view.load();
  assert.equal(first, view.load());
  await assert.rejects(first, /无法加载 FlowLoom 资源 model\.js/);
  assert.equal(removed.length, 1);
  assert.equal(harnessState.menuRenders, 0, 'failed resource load must not rerender the host menu');
  assert.deepEqual(requested, ['flowloom/style.css', 'flowloom/model.js']);
  const second = view.load();
  assert.notEqual(first, second);
  await second;
  assert.equal(harnessState.menuRenders, 1, 'successful resource load must rerender the host menu once');
  assert.equal(view.load(), second);
  assert.deepEqual(requested.slice(2), ['flowloom/style.css', 'flowloom/model.js', 'flowloom/icons.js', 'flowloom/identity.js', 'flowloom/render.js']);

  // An absent or non-boolean permission must never trigger private reads.
  for (const permission of [false, undefined, 'true', true]) {
    L.hasViewPermission = () => permission;
    called.length = 0;
    const root = view.render();
    await new Promise(resolve => setImmediate(resolve));
    assert.match(root.innerHTML, /data-fl-tab="overview"/);
    const writable = permission === true;
    const expected = ['status', 'catalog', ...(writable ? ['settings', 'policy', 'devices'] : []), 'wan_status'];
    assert.deepEqual(called, expected);
    assert.equal(root.innerHTML.includes('data-fl-tab="capture"'), writable);
    const app = root._flowloom;
    assert.equal(app.capacity({}), '');
    app.state.status.stats = { dropped: 42, rejected: 7, evicted: 11, sample_full: 13 };
    app.state.status.health = { limited: 30, table_full: 4 };
    assert.match(app.overview(), /<h1>仪表盘<\/h1>/);
    assert.match(app.rules(), /其他观察损失<\/span><strong>1<\/strong>/);
    assert.match(app.rules(), /核心流表淘汰<\/span><strong>11<\/strong>/);
    app.state.status.health.table_full = 6;
    assert.match(app.rules(), /其他观察损失<\/span><strong>—<\/strong>/);
    delete app.state.status.health.table_full;
    assert.match(app.rules(), /其他观察损失<\/span><strong>—<\/strong>/);
    app.state.status.gaps = [
      { reason: 'no_host', flows: 1 }, { reason: 'udp_443', flows: 5 },
      { reason: 'no_client_data', flows: 3 }, { reason: 'midstream', flows: 4 },
      { reason: 'http_disabled', flows: 2 }, { reason: 'tcp_other', flows: 6 },
      { reason: 'udp_53', flows: 7 }, { reason: 'stun_binding', flows: 9 },
      { reason: 'turn_control', flows: 8 }
    ];
    const diagnostics = app.rules();
    assert.equal((diagnostics.match(/class="fl-rule-row"/g) || []).length, Math.min(48, services.length));
    assert.match(diagnostics, /data-fl-rule-page/);
    app.ruleSearch = '#' + services.at(-1).id;
    assert.equal((app.rules().match(/class="fl-rule-row"/g) || []).length, 1);
    app.ruleSearch = '';
    app.state.status.services = services.map(({ id }) => ({
      id, flows: 1, up_bytes: '1', down_bytes: '1'
    }));
    assert.equal((app.services().match(/class="fl-table-primary"/g) || []).length, services.length);
    assert.ok(diagnostics.includes('UDP 53') && diagnostics.includes('缺少主机名'));
    assert.match(diagnostics, /STUN Binding 请求/);
    assert.match(diagnostics, /TURN 控制请求/);
    assert.ok(diagnostics.indexOf('UDP 53') < diagnostics.indexOf('UDP 443'));
    assert.equal(app.state.status.gaps[0].reason, 'no_host');
    assert.equal(app.gaps([]), '');
    assert.equal(app.gaps(undefined), '');
    assert.deepEqual(called, expected);
    assert.equal(timers.size, 1);
    view.remove();
    assert.equal(timers.size, 0);
    assert.equal(root.innerHTML, '');
  }
  console.log('LuCI loader retry, module order, RPC signatures, permissions and teardown passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
