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
  const timers = new Map(), downloads = [], filenames = [], listeners = {};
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
        if (tag === 'a') return { click() { downloads.push(blob); filenames.push(this.download); } };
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
  return { api, app, capture, notice, rendered, downloads, filenames, tab, advance, timers,
    repaintCount: () => renders, poll: async () => { scheduled(); await flush(); } };
}

async function checkGaps() {
  const legacy = { client: '192.0.2.20', dst: '203.0.113.25', proto: 'tcp', port: 443,
    sport: 50000, id: 0, reason: 'no_evidence', evidence: 'none', host: '', flows: 1 };
  const blank = { ...legacy, sport: 50001, gap: '' };
  const handshake = { ...legacy, sport: 50002, gap: 'no_syn_ack' };
  const again = { ...handshake, sport: 50003 };
  const midstream = { ...legacy, sport: 50004, gap: 'midstream' };
  const rows = [legacy, blank, handshake, midstream, again];
  for (const gap of ['udp_443', 'udp_53', 'udp_other', 'tcp_other', 'midstream',
    'seq_unverified', 'http_disabled', 'no_syn_ack', 'no_client_data', 'no_host']) {
    const entry = { ...legacy, gap };
    const label = model.gapLabel(entry);
    assert.match(label, /[\u4e00-\u9fff]/);
    for (const query of [gap.toUpperCase(), label]) {
      assert.deepEqual(model.matchRecords([legacy, entry], 'unknown', query), [entry]);
    }
  }
  assert.equal(model.gapLabel(legacy), '');
  assert.equal(model.gapLabel(blank), '');
  assert.deepEqual(model.matchRecords(rows, 'unknown', '未知原因'), []);
  assert.deepEqual(model.matchRecords(rows, 'unknown', '缺少证据 203.0.113.25 SYN-ACK'), [handshake, again]);
  assert.deepEqual(model.matchRecords(rows, 'known', 'no_syn_ack'), []);
  // Old and empty gap fields can be grouped, but different details cannot.
  assert.deepEqual(model.repeatedUnknown(rows),
    [{ row: legacy, count: 2 }, { row: handshake, count: 2 }]);
  assert.deepEqual(model.repeatedUnknown([handshake, midstream]), []);
  assert.deepEqual(model.serialize([legacy, blank], 'ndjson').trim().split('\n')
    .map(line => JSON.parse(line).gap), ['', '']);
  assert.ok(model.serialize([legacy, blank], 'csv').trim().split('\r\n').slice(1)
    .every(line => line.endsWith(',""')));
  assert.match(model.serialize([{ ...legacy, gap: '=1+1' }], 'csv'), /"'=1\+1"/);

  const { api, app, tab, downloads, filenames } = harness();
  await flush();
  api.remaining = 30;
  api.rows = [...rows, { ...legacy, gap: '<future>' }];
  await tab('unknown');
  const page = app.unknown();
  assert.match(page, /data-fl-action="export-ndjson"/);
  const [summary, table] = page.split('id="fl-records-table"');
  for (const section of [summary, table]) {
    assert.match(section, /缺少证据/);
    assert.match(section, /采样期间未见有效 SYN-ACK/);
    assert.doesNotMatch(section, /未知原因/);
  }
  assert.doesNotMatch(summary, /从连接中途/);
  assert.match(table, /从连接中途/);
  assert.match(table, /&lt;future&gt;/);
  assert.doesNotMatch(page, /<future>/);
  app.recordMode = 'unknown';
  app.recordSearch = 'no_syn_ack';
  await app.action('export');
  const csv = (await downloads[0].text()).trim().split('\r\n');
  assert.equal(csv[0], 'client,dst,sport,port,proto,host,id,name,reason,evidence,flows,up_bytes,down_bytes,last,gap');
  assert.equal(csv.length, 3);
  assert.match(csv[1], /"50002".*"no_evidence".*"no_syn_ack"$/);
  assert.match(csv[2], /"50003".*"no_evidence".*"no_syn_ack"$/);
  api.rows = [midstream, { ...handshake, sport: 50123 }];
  app.recordSearch = '采样期间未见有效';
  await app.action('export-ndjson');
  assert.deepEqual(filenames, ['flowloom-records.csv', 'flowloom-records.ndjson']);
  assert.equal(downloads[1].type, 'application/x-ndjson;charset=utf-8');
  const entry = JSON.parse(await downloads[1].text());
  assert.deepEqual(Object.keys(entry), model.fields);
  assert.equal(entry.sport, 50123);
  assert.equal(entry.reason, 'no_evidence');
  assert.equal(entry.gap, 'no_syn_ack');
  api.remaining = 0;
  await app.action('export-ndjson');
  assert.equal(downloads.length, 2);
  assert.ok(!app.state.records.rows);
  app.destroy();
}

async function main() {
  await checkGaps();
  for (const code of ['no_endpoint_rule', 'missing_fragment', 'duplicate_ordinal', 'count_only'])
    assert.match(model.reason(code), /[\u4e00-\u9fff]/);
  const h = harness();
  const { api, app, tab, advance, downloads, capture, rendered, notice } = h;
  const row = { client: '192.0.2.5', dst: '198.51.100.8', sport: 51831, port: 443,
    proto: 'tcp', id: 0, reason: 'no_rule', evidence: 'tls_sni', host: 'old.example' };
  const traffic = [row, { ...row, sport: 51832 }, { ...row, client: '192.0.2.6' },
    { ...row, dst: '198.51.100.9' }, { ...row, proto: 'udp' }, { ...row, port: 853 },
    { ...row, host: '' }, { ...row, host: 'other.example' }, { ...row, evidence: 'none' },
    { ...row, reason: 'truncated' }, { ...row, id: 1001 }];
  assert.deepEqual(model.repeatedUnknown(traffic), [{ row, count: 2 }]);
  const sameTarget = { ...row, host: '', proto: 'udp', evidence: 'none', reason: 'no_endpoint_rule' };
  assert.deepEqual(model.repeatedUnknown([...traffic, sameTarget, { ...sameTarget, sport: 51844 },
    { ...sameTarget, sport: 51845 }]), [{ row: sameTarget, count: 3 }, { row, count: 2 }]);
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
  api.rows = [{ ...row, host: 'new.example' }, { ...row, host: 'old.example' },
    { ...row, host: 'new.example', sport: 51832 }];
  await app.action('export');
  assert.equal(downloads.length, 1);
  const csv = await downloads[0].text();
  assert.match(csv, /new\.example/);
  assert.match(csv, /198\.51\.100\.8/);
  assert.doesNotMatch(csv, /old\.example/);
  assert.match(csv, /51831/);
  assert.match(csv, /51832/);
  assert.match(rendered['[data-fl-endpoints]'], /new\.example · 2 条/);
  assert.doesNotMatch(rendered['[data-fl-endpoints]'], /old\.example/);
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
  assert.doesNotMatch(rendered['[data-fl-endpoints]'], /new\.example/);
  assert.equal(app.recordSearch, '');
  assert.match(rendered['[data-fl-endpoints]'], /<div data-fl-endpoints><\/div>/);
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
  console.log('Gap grouping, CSV/NDJSON, start/stop, expiry, export freshness, stale replies and form isolation passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
