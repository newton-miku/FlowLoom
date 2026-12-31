// SPDX-License-Identifier: GPL-2.0-only
// Exercise the production renderer with a delayed daemon and a virtual clock.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');

const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function harness() {
  let now = 0, next = 0, scheduled, renders = 0, blob;
  const timers = new Map(), downloads = [], listeners = {};
  const capture = {}, notice = {}, rendered = {};
  const root = {
    classList: { add() {} },
    addEventListener(type, fn) { listeners[type] = fn; },
    set innerHTML(value) { ++renders; this.html = value; },
    querySelectorAll() { return []; },
    querySelector(sel) {
      if (sel === '[data-fl-detail]') return capture;
      if (sel === '[data-fl-notice]') return notice;
      return { replaceWith(node) { rendered[sel] = node.markup; } };
    }
  };
  const context = vm.createContext({
    FlowLoomModel: model, Blob, Date: { now() { return now; } },
    setInterval(callback) { scheduled = callback; return 1; },
    clearInterval() { scheduled = null; },
    setTimeout(fn, delay) { timers.set(++next, { fn, at: now + delay }); return next; },
    clearTimeout(id) { timers.delete(id); },
    URL: { createObjectURL(data) { blob = data; return 'blob:local'; }, revokeObjectURL() {} },
    document: {
      createElement(tag) {
        if (tag === 'a') return { click() { downloads.push(blob); } };
        return { querySelector() { return { markup: this.innerHTML }; } };
      }
    }
  });
  context.window = context;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../htdocs/luci-static/resources/flowloom/render.js'), 'utf8'), context);
  async function advance(ms) {
    const target = now + ms;
    for (;;) {
      const entry = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!entry || entry[1].at > target) break;
      now = entry[1].at;
      timers.delete(entry[0]);
      entry[1].fn();
      await flush();
    }
    now = target;
  }
  const api = {
    remaining: 0, rows: [], commands: [], reads: 0,
    status() { return { online: true, detail_left: this.remaining }; },
    settings() { return { enabled: true, interface: 'br-lan' }; },
    policy() { return { installed: true }; },
    records() { ++this.reads; return { rows: this.rows, evicted: 0 }; },
    detail(seconds) { this.commands.push(seconds); return { ok: true }; }
  };
  context.FlowLoomUI.mount(root, api, { canWrite: true });
  const app = root._flowloom;
  async function tab(name) {
    listeners.click({ target: { closest: () => ({ getAttribute: () => name }) } });
    await flush();
  }
  return { api, app, capture, notice, rendered, downloads, tab, advance, timers,
    repaintCount: () => renders, poll: async () => { scheduled(); await flush(); } };
}

async function main() {
  for (const code of ['no_endpoint_rule', 'missing_fragment', 'duplicate_ordinal', 'count_only'])
    assert.match(model.reason(code), /[\u4e00-\u9fff]/);
  const h = harness();
  const { api, app, tab, advance, downloads, capture, rendered, notice } = h;
  const row = { client: '192.0.2.5', dst: '198.51.100.8', sport: 51831, port: 443,
    proto: 'tcp', id: 0, reason: 'no_rule', evidence: 'tls_sni', host: 'old.example' };
  await flush();
  assert.equal(api.reads, 0);
  await tab('capture');
  const editing = h.repaintCount();
  await app.action('capture-start');
  assert.match(capture.innerHTML, /等待核心确认/);
  await advance(700);
  api.remaining = 60;
  await advance(700);
  assert.match(capture.innerHTML, /已开启/);
  assert.equal(h.repaintCount(), editing, 'confirmation replaced the capture form');
  assert.equal(api.reads, 0);

  api.rows = [row];
  await tab('unknown');
  assert.match(rendered['#fl-records-table'], /old\.example/);
  app.recordMode = 'unknown';
  app.recordSearch = 'new.example';
  api.rows = [{ ...row, host: 'new.example' }, { ...row, host: 'old.example' }];
  await app.action('export');
  assert.equal(downloads.length, 1);
  const csv = await downloads[0].text();
  assert.match(csv, /new\.example/);
  assert.match(csv, /198\.51\.100\.8/);
  assert.doesNotMatch(csv, /old\.example/);
  const before = h.repaintCount();
  await h.poll();
  await app.action('refresh');
  assert.equal(h.repaintCount(), before, 'records poll replaced the filter input');

  // A download already in flight must not restore rows after stop + restart.
  const stale = deferred(), records = api.records;
  api.records = () => stale.promise;
  const pending = app.action('export');
  await flush();
  api.records = records;
  await app.action('capture-stop');
  assert.ok(!app.state.records.rows);
  assert.doesNotMatch(rendered['#fl-records-table'], /old\.example/);
  await app.action('export');
  api.remaining = 0;
  await advance(700);
  assert.match(notice.textContent, /已停止并清空/);
  await app.action('capture-start');
  api.rows = [{ ...row, host: 'new.example' }];
  api.remaining = 2;
  await advance(700);
  stale.resolve({ rows: [row] });
  await pending;
  assert.equal(downloads.length, 1);
  assert.equal(app.state.records.rows[0].host, 'new.example');
  assert.deepEqual(api.commands, [604800, 0, 604800]);

  // There is no periodic rerender on the route page. A deadline must still
  // invalidate pending reads without replacing unsaved edits in the editor.
  await tab('routes');
  const routeEdits = h.repaintCount();
  api.remaining = 0;
  await advance(2000);
  assert.equal(h.repaintCount(), routeEdits);
  assert.equal(app.state.status.detail_left, 0);
  assert.match(notice.textContent, /到期/);
  await tab('unknown');
  await app.action('export');
  assert.equal(downloads.length, 1);
  assert.ok(!app.state.records.rows);
  api.remaining = 1;
  await h.poll();
  assert.equal(app.state.records.rows.length, 1);
  api.remaining = 0;
  await advance(1000);
  assert.ok(!app.state.records.rows);
  assert.doesNotMatch(rendered['#fl-records-table'], /198\.51\.100\.8/);
  assert.match(rendered['#fl-records-table'], /当前筛选没有记录/);
  api.remaining = 30;
  await h.poll();
  api.records = () => Promise.reject(new Error('denied'));
  await app.action('export');
  assert.match(notice.textContent, /denied/);
  assert.ok(!app.state.records.rows);
  assert.equal(downloads.length, 1);
  api.records = records;

  await app.action('capture-stop');
  await advance(2100);
  assert.match(notice.textContent, /尚未确认/);
  assert.match(app.detailPanel(), /停止尚未确认/);
  await app.action('export');
  assert.equal(downloads.length, 1);
  assert.ok(!app.state.records.rows);
  api.remaining = 0;
  await h.poll();
  await app.action('capture-start');
  assert.ok(h.timers.size);
  app.destroy();
  assert.equal(h.timers.size, 0);
  console.log('Delayed detail start/stop, expiry, export freshness, stale replies and form isolation passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
