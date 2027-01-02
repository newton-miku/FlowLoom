// SPDX-License-Identifier: GPL-2.0-only
// Check each native LuCI view through a small module loader harness.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const resources = path.join(root, 'htdocs/luci-static/resources');
const requested = [];
const calls = [];
const roots = [];
const baseclass = { extend(obj) { return obj; } };
const view = { extend(obj) { return obj; } };
const rpc = { declare(def) {
  assert.ok(def.object === 'flowloom' || (def.object === 'luci-rpc' && def.method === 'getNetworkDevices'));
  assert.equal(def.reject, true);
  calls.push({ method: def.method, params: def.params || [] });
  return function () {};
} };
const app = {
  load() { return Promise.resolve(); },
  mount(rootNode, api, options) {
    roots.push({ root: rootNode, api, options });
    rootNode._flowloom = { destroy() { rootNode.innerHTML = ''; } };
    return rootNode;
  }
};
const L = {
  hasViewPermission() { return true; },
  url(...parts) { return '/cgi-bin/luci/' + parts.join('/'); }
};
const document = { createElement() { return { innerHTML: '' }; } };
const context = vm.createContext({ baseclass, view, rpc, app, L, document });

function read(file) { return fs.readFileSync(path.join(resources, file), 'utf8'); }
function load(file, vars = {}) {
  Object.assign(context, vars);
  return vm.runInContext('(function () {\n' + read(file) + '\n})()', context, { filename: file });
}

const page = load('flowloom/page.js');
const names = ['dashboard', 'services', 'unknown', 'rules', 'capture', 'routes'];
const menu = {overview: 'overview', services: 'network', unknown: 'diagnostics', rules: 'rules', capture: 'admin', routes: 'routes'};
for (const name of names) {
  const module = load('view/flowloom/' + name + '.js', { page });
  assert.equal(typeof module.load, 'function', name);
  assert.equal(typeof module.render, 'function', name);
  assert.equal(module.load() instanceof Promise, true, name);
  const node = module.render();
  assert.equal(node, roots.at(-1).root, name);
  assert.equal(roots.at(-1).options.page, name === 'dashboard' ? 'overview' : name, name);
  assert.equal(roots.at(-1).options.canWrite, true, name);
  for (const [target, key] of Object.entries(menu))
    assert.equal(roots.at(-1).options.url(target), '/cgi-bin/luci/admin/flowloom/' + key);
  module.remove();
}

assert.deepEqual(calls.map(x => x.method),
  ['status', 'interfaces', 'getNetworkDevices', 'devices', 'catalog', 'rule_status', 'rule_update', 'rule_upload', 'wan_status',
    'records', 'records_page', 'history', 'visits', 'settings', 'policy', 'configure', 'detail', 'http_diag', 'http_samples',
    'trace_diag', 'trace_samples', 'route']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'trace_diag').params), ['seconds', 'mode', 'client', 'port']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'trace_samples').params), ['epoch', 'before']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'http_diag').params), ['seconds']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'http_samples').params), []);
assert.deepEqual(Array.from(calls.find(call => call.method === 'rule_update').params), ['action']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'rule_upload').params), ['session', 'offset', 'size', 'data']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'records_page').params),
  ['cursor', 'limit', 'scope', 'ids', 'clients', 'query', 'since', 'until']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'history').params),
  ['period', 'since', 'until', 'scope', 'ids', 'clients']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'visits').params),
  ['period', 'since', 'until', 'scope', 'ids', 'clients', 'cursor']);
assert.deepEqual(Array.from(calls.find(call => call.method === 'configure').params),
  ['enabled', 'interface', 'profile', 'mode', 'learning', 'http', 'detail_rows']);
console.log('Native LuCI page factory and six view entry points passed');
