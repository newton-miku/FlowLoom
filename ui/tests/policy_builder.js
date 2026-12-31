// SPDX-License-Identifier: GPL-2.0-only
// Offline integration: render the form, generate policies and ask the C parser.
// check and plan are read-only. This test never applies a policy.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');

const policy = process.env.FLOWLOOM_TEST_POLICY ||
  path.resolve(__dirname, '..', '..', 'policy', process.platform === 'win32' ? 'flowloom-policy.exe' : 'flowloom-policy');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'flowloom ui '));
const config = path.join(temp, 'ui.conf');

function validate(text) {
  fs.writeFileSync(config, text, 'utf8');
  assert.equal(execFileSync(policy, ['check', config], { encoding: 'utf8' }).trim(), 'ok');
  return execFileSync(policy, ['plan', config], { encoding: 'utf8' });
}

async function test() {
  const contract = require('./contract.json');
  assert.deepEqual(model.fields, contract.unknown_export);

  // Use the form rendered by the actual UI. A hand-written mock form would
  // miss omitted fields or UI options that the model does not understand.
  global.window = { FlowLoomModel: model };
  require('../htdocs/luci-static/resources/flowloom/render.js');
  const root = {
    classList: { add() {} }, addEventListener() {}, querySelectorAll() { return []; }
  };
  const api = {
    status() { return { online: true, capabilities: { policy: true } }; },
    route(action, text) {
      assert.equal(action, 'plan');
      return { ok: true, preview: validate(text) + '<test>' };
    }
  };
  window.FlowLoomUI.mount(root, api);
  const app = root._flowloom;
  try {
    await new Promise(resolve => setImmediate(resolve));
    app.state.tab = 'routes';
    app.render();
    const form = {};
    for (const [tag, name] of root.innerHTML.matchAll(/<input [^>]*data-fl-p="([^"]+)"[^>]*>/g)) {
      form[name] = tag.includes('type="checkbox"') ? /\bchecked\b/.test(tag) : tag.match(/\bvalue="([^"]*)"/)[1];
    }
    for (const [, name, body] of root.innerHTML.matchAll(/<select data-fl-p="([^"]+)">([\s\S]*?)<\/select>/g)) {
      const options = Array.from(body.matchAll(/<option value="([^"]+)"[^>]*>/g));
      form[name] = (options.find(option => option[0].includes('selected')) || options[0])[1];
    }
    const initialText = root.innerHTML.match(/<textarea [^>]*data-fl-route-config[^>]*>([\s\S]*?)<\/textarea>/)[1];
    validate(initialText);
    const built = model.buildPolicy(form);
    assert.match(built, /^wan 1 line1 wan0 198\.51\.100\.1 198\.51\.100\.2 0\.0\.0\.0\/0 100 1$/m);
    assert.match(built, /^wan 2 line2 wan1 203\.0\.113\.1 203\.0\.113\.2 0\.0\.0\.0\/0 100 3$/m);
    const plan = validate(built);
    assert.match(plan, /wans 2 groups 2 rules 1 services 1/);
    assert.match(plan, /wan 2 .*metric=100 weight=3/);
    assert.match(validate(model.buildPolicy({ ...form, fallback: true })), /rules 2/);
    assert.match(validate(model.buildPolicy({ ...form, rule: false, service: false,
      wan1gw: '-', wan1weight: '7', wan2weight: '4', defaultgroup: 'dual' })), /rules 0 services 0/);
    const endpoint = { id: 2001, name: '腾讯云 DNSPod', client: '192.0.2.5',
      dst: '119.29.29.29', proto: 'udp', port: 53, evidence: 'endpoint', flows: 1 };
    const rows = [{ ...endpoint, sport: 50000 }, { ...endpoint, sport: 50001 },
      { id: 0, client: '192.0.2.6', dst: '192.0.2.9', host: '=1+1', proto: 'udp', port: 53 }];
    const groups = model.endpoints(rows);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].flows, 2);
    assert.equal(model.matchRecords(rows, 'unknown', '53').length, 1);
    assert.equal(model.matchRecords(rows, 'all', 'DNSPod 50001').length, 1);
    assert.ok(model.serialize(rows, 'csv').includes("\"'=1+1\""));
    assert.ok(model.serialize(rows, 'csv').includes('50001'));
    app.state.records = { rows };
    assert.match(app.unknown(), /腾讯云 DNSPod/);
    assert.match(app.unknown(), /2 条记录/);

    for (const update of [
      { wan1dev: 'bad\nname' }, { wan1dev: 'wan0\n' }, { wan1dev: '--help' },
      { wan2dev: 'wan0' }, { select: 'sticky' }, { failure: 'block' }, { service: 'true' },
      { rule: 1 }, { fallback: '0' }, { defaultgroup: 'primary' }, { rulegroup: 'other' },
      { ruleproto: '*', ruleport: '443' }, { wan2weight: '1001' }, { wan2gw: '300.0.0.1' }
    ]) assert.throws(() => model.buildPolicy({ ...form, ...update }), Error, JSON.stringify(update));

    app.draft = built;
    root.querySelector = () => ({ value: built });
    await app.action('route-plan');
    assert.match(root.innerHTML, /data-fl-preview/);
    assert.match(root.innerHTML, /wans 2 groups 2/);
    assert.ok(root.innerHTML.includes('&lt;test&gt;'));
    root.querySelector = () => ({ value: '' });
    await app.action('route-plan');
    assert.match(root.innerHTML, /请先填写策略配置/);
    root.querySelector = () => ({ value: built });
    window.confirm = () => true;
    api.route = () => ({ ok: false, message: '策略已重载，但健康监控启动失败' });
    api.policy = () => ({ state: { active: true, lines: [] }, config: built });
    await app.action('route-apply');
    assert.match(root.innerHTML, /策略已重载，但健康监控启动失败/);
    assert.match(root.innerHTML, /当前已接管/);
    assert.ok(!root.innerHTML.includes('data-fl-preview'));
    api.policy = () => ({ installed: false, state: null });
    await app.refresh();
    assert.ok(!root.innerHTML.includes('data-fl-tab="routes"'));
    api.status = () => ({ online: true, capabilities: { policy: false } });
    api.policy = () => ({ installed: true, error: '<broken>', state: null });
    await app.refresh();
    assert.match(root.innerHTML, /data-fl-tab="routes"/);
    app.state.tab = 'routes';
    app.render();
    assert.match(root.innerHTML, /接管状态未知/);
    assert.match(root.innerHTML, /&lt;broken&gt;/);
    assert.match(root.innerHTML, /data-fl-action="route-stop"/);
    api.status = () => ({ online: true, capabilities: { policy: true } });
    api.policy = () => Promise.reject(new Error('rpc failed'));
    await app.refresh();
    assert.match(root.innerHTML, /无法读取策略状态/);
    assert.match(root.innerHTML, /data-fl-action="route-stop"/);
    let privateReads = 0;
    api.records = api.policy = api.settings = () => { privateReads++; return {}; };
    app.canWrite = false;
    await app.refresh();
    assert.equal(privateReads, 0);
    assert.ok(!root.innerHTML.includes('data-fl-tab="routes"'));
  } finally {
    app.destroy();
  }
}

test().then(() => console.log('UI policy builder -> flowloom-policy check/plan ok'))
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(temp, { recursive: true, force: true }));
