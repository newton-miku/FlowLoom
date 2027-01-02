// SPDX-License-Identifier: GPL-2.0-only
// Offline integration: render the form, generate policies and ask the C parser.
// check, plan and ip only inspect generated text. Never apply a policy here.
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
    app.state.catalog = require('../../engine/rules/services.json');
    app.render();
    const form = {};
    for (const [tag, name] of root.innerHTML.matchAll(/<input [^>]*data-fl-p="([^"]+)"[^>]*>/g)) {
      form[name] = tag.includes('type="checkbox"') ? /\bchecked\b/.test(tag) : tag.match(/\bvalue="([^"]*)"/)[1];
    }
    for (const [, name, body] of root.innerHTML.matchAll(/<select data-fl-p="([^"]+)">([\s\S]*?)<\/select>/g)) {
      const options = Array.from(body.matchAll(/<option value="([^"]*)"[^>]*>/g));
      form[name] = (options.find(option => option[0].includes('selected')) || options[0])[1];
    }
    const editorText = () => root.innerHTML.match(/<textarea [^>]*data-fl-route-config[^>]*>([\s\S]*?)<\/textarea>/)[1];
    const initialText = editorText();
    validate(initialText);
    assert.match(root.innerHTML, /LAN 源前缀/);
    assert.match(root.innerHTML, /静态规则（rule）.*已学习的应用（service）.*兜底规则（fallback）.*默认组（default）/);
    assert.equal(form.rule, false);
    assert.equal(form.service, true);
    assert.equal(form.fallback, true);
    const built = model.buildPolicy(form);
    for (const text of [initialText, built]) {
      assert.doesNotMatch(text, /^rule /m);
      assert.match(text, /^service 1001 dual\r?\nfallback 4 \* \* tcp 443 dual$/m);
    }
    assert.match(built, /^wan 1 line1 wan0 198\.51\.100\.1 198\.51\.100\.2 0\.0\.0\.0\/0 100 1$/m);
    assert.match(built, /^wan 2 line2 wan1 203\.0\.113\.1 203\.0\.113\.2 0\.0\.0\.0\/0 100 3$/m);
    const plan = validate(built);
    assert.match(plan, /wans 2 groups 2 rules 1 services 1/);
    const seen = Object.keys(form).filter(k => k.startsWith('game-'));
    assert.equal(seen.length, 51);
    assert.match(root.innerHTML, /Steam · #1039.*Steam 下载 · #5001/);
    assert.match(root.innerHTML, /WeGame · #3342.*WeGame 下载 · #5002/);
    const split = { ...form, service: false, 'game-1039': 'wan2', 'game-5001': 'wan1',
      'game-3342': 'wan2', 'game-5002': 'wan1', 'game-5026': 'dual' };
    const games = model.buildPolicy(split);
    assert.match(games, /^group wan1 main random 1:10:1$/m);
    assert.match(games, /^group wan2 main random 2:10:1$/m);
    assert.match(games, /^service 1039 wan2\nservice 5001 wan1\nservice 3342 wan2\nservice 5002 wan1\nservice 5026 dual$/m);
    assert.match(validate(games), /wans 2 groups 4 rules 1 services 5/);
    assert.throws(() => model.buildPolicy({ ...split, service: true, serviceid: '1039' }), /重复/);
    assert.throws(() => model.buildPolicy({ ...split, 'game-5001': 'wan1\nservice 1039 wan1' }), /游戏线路/);
    assert.throws(() => model.buildPolicy({ ...split, 'game-1\n': 'wan1' }), /游戏服务编号/);
    validate(built);
    assert.match(plan, /wan 2 .*metric=100 weight=3/);
    const defaultRoutes = execFileSync(policy, ['ip', config], { encoding: 'utf8' });
    assert.equal((defaultRoutes.match(/route add /g) || []).length, 2);
    for (const id of [1, 2]) {
      const key = 'wan' + id + 'source';
      const label = 'WAN ' + id + ' 附加目标网段';
      assert.ok(root.innerHTML.includes(label + '<input data-fl-p="' + key + '"'));
      assert.throws(() => model.buildPolicy({ ...form, [key]: '192.0.2.0/33' }),
        { message: '请检查 ' + label });
      const prefix = '198.18.' + id + '.0/24';
      validate(model.buildPolicy({ ...form, [key]: prefix }));
      const routes = execFileSync(policy, ['ip', config], { encoding: 'utf8' });
      assert.ok(routes.includes('route add ' + prefix + ' dev wan' + (id - 1) + ' proto 196 table ' + (1000 + id)));
    }
    const legacy = model.buildPolicy({ ...form, rule: true, fallback: false });
    assert.match(legacy, /^rule 4 \* \* tcp 443 dual$/m);
    assert.doesNotMatch(legacy, /^fallback /m);
    validate(legacy);
    // A saved explicit rule stays intact until the user chooses to generate
    // a draft. Even then nothing is saved or applied by the form builder.
    api.policy = () => ({ installed: true, config: legacy });
    await app.refresh();
    assert.equal(editorText(), legacy);
    root.querySelectorAll = selector => selector === '[data-fl-p]' ?
      Object.entries(form).map(([key, value]) => ({
        type: typeof value === 'boolean' ? 'checkbox' : 'text',
        getAttribute: () => key, value, checked: value
      })) : [];
    await app.action('policy-build');
    assert.equal(editorText(), built);
    assert.equal(app.state.policy.config, legacy);
    root.querySelectorAll = () => [];
    const explicit = model.buildPolicy({ ...form, rule: true, ruleproto: 'udp', ruleport: '53',
      rulegroup: 'backup', servicegroup: 'backup' });
    assert.match(explicit, /^rule 4 \* \* udp 53 backup\r?\nservice 1001 backup\r?\nfallback 4 \* \* tcp 443 dual$/m);
    assert.match(validate(explicit), /rules 2 services 1/);
    assert.match(validate(model.buildPolicy({ ...form, fallback: false, service: false,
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
      { rule: 1 }, { fallback: '0' }, { defaultgroup: 'primary' }, { rule: true, rulegroup: 'other' },
      { rule: true, ruleproto: '*', ruleport: '443' }, { fallbackproto: '*', fallbackport: '443' },
      { fallbackgroup: 'other' }, { wan2weight: '1001' }, { wan2gw: '300.0.0.1' }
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

test().then(() => console.log('UI policy builder -> flowloom-policy check/plan/ip ok'))
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => fs.rmSync(temp, { recursive: true, force: true }));
