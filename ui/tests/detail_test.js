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

function harness(page, overrides, canWrite = true) {
  let now = 0, next = 0, scheduled, interval, renders = 0, blob;
  const timers = new Map(), downloads = [], filenames = [], listeners = {};
  const events = new Map();
  const watch = {
    addEventListener(type, fn) { events.set(type, fn); },
    removeEventListener(type, fn) {
      assert.equal(events.get(type), fn);
      events.delete(type);
    }
  };
  const capture = {}, notice = {}, rendered = {};
  const root = {
    classList: { add() {} },
    addEventListener(type, fn) { listeners[type] = fn; },
    set innerHTML(value) { ++renders; this.html = value; },
    querySelectorAll() { return []; },
    querySelector(sel) {
      if (sel === '[data-fl-detail]') return capture;
      if (sel === '[data-fl-notice]') return notice;
      if (['[data-fl-filter-count]', '[data-fl-endpoints]', '#fl-records-table'].includes(sel))
        return { replaceWith(node) { rendered[sel] = node.markup; } };
      return null;
    }
  };
  const context = vm.createContext({
    FlowLoomModel: model, Blob, Date: class extends Date { static now() { return now; } },
    ...watch,
    setInterval(callback, delay) { scheduled = callback; interval = delay; return 1; },
    clearInterval() { scheduled = null; },
    setTimeout(fn, delay) { timers.set(++next, { fn, at: now + delay }); return next; },
    clearTimeout(id) { timers.delete(id); },
    URL: { createObjectURL(data) { blob = data; return 'blob:local'; }, revokeObjectURL() {} },
    document: {
      ...watch,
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
  Object.assign(api, overrides);
  context.FlowLoomUI.mount(root, api, { canWrite, page, url: target => '#' + target });
  const app = root._flowloom;
  async function tab(name) {
    listeners.click({ target: { closest: () => ({ getAttribute: () => name }) } });
    await flush();
  }
  return { api, app, root, capture, notice, rendered, downloads, filenames, tab, advance, timers, events,
    visibility(hidden) { context.document.hidden = hidden; events.get('visibilitychange')?.({ type: 'visibilitychange' }); },
    pageshow(persisted) { events.get('pageshow')?.({ type: 'pageshow', persisted }); },
    repaintCount: () => renders, period: () => interval, tick: () => scheduled,
    poll: async () => { scheduled(); await flush(); } };
}

async function checkCapturePolling() {
  let reads = 0;
  const h = harness('capture', {
    status() { ++reads; return { online: true, detail_left: this.remaining }; }
  });
  await flush();
  const { app, api, capture } = h;
  assert.equal(h.period(), 15000);
  assert.match(capture.innerHTML, /已关闭/);
  app.captureDraft.interface = 'lan1';
  const renders = h.repaintCount();
  // A second tab can start capture while this page is visible or suspended.
  api.remaining = 90;
  await h.poll();
  assert.match(capture.innerHTML, /已开启/);
  api.remaining = 0;
  await h.poll();
  assert.match(capture.innerHTML, /已关闭/);
  h.visibility(true);
  api.remaining = 120;
  await h.poll();
  assert.equal(reads, 3);
  h.visibility(false);
  await flush();
  h.pageshow(true);
  await flush();
  assert.equal(reads, 4, 'restoration must not issue two requests');
  assert.match(capture.innerHTML, /已开启/);
  await h.advance(500);
  h.pageshow(false);
  assert.equal(reads, 4, 'normal pageshow should not duplicate first load');
  h.pageshow(true);
  await flush();
  assert.equal(reads, 5);
  assert.equal(h.repaintCount(), renders);
  assert.equal(app.captureDraft.interface, 'lan1');

  const status = api.status, slow = deferred();
  api.status = () => { ++reads; return slow.promise; };
  await h.poll();
  h.visibility(true);
  h.visibility(false);
  await h.poll();
  assert.equal(reads, 6, 'overlapping status polls');
  api.status = status;
  slow.resolve({ online: true, detail_left: 50 });
  await flush();
  for (const field of ['saving', 'refreshing', 'detailPending']) {
    const original = app[field];
    app[field] = true;
    h.visibility(true);
    h.visibility(false);
    await h.poll();
    app[field] = original;
  }
  assert.equal(reads, 6, 'background poll interrupted an operation');
  assert.equal(api.reads, 0);
  assert.deepEqual(api.commands, []);
  const retired = h.tick();
  app.destroy();
  assert.equal(h.events.size, 0);
  retired();
  assert.equal(reads, 6);
  const denied = harness('capture', { status() { ++reads; } }, false);
  denied.visibility(true);
  denied.visibility(false);
  denied.pageshow(true);
  await flush();
  assert.equal(reads, 6);
  assert.equal(denied.tick(), undefined);
  denied.app.destroy();
}

async function checkRevocation() {
  for (const page of ['overview', 'services', 'rules', 'unknown', 'capture', 'routes']) {
    let reads = 0;
    const h = harness(page, {
      status() { ++reads; return { online: true, detail_left: 120 }; },
      rows: [{ host: 'private.example' }]
    });
    await flush();
    const { app, api } = h;
    const tick = h.tick(), before = reads;
    app.recordSearch = 'private.example';
    app.state.deviceInfo = { devices: [{ name: 'private-device' }] };
    app.state.settings = { enabled: true, interface: 'lan1' };
    app.captureDraft.interface = 'lan1';
    app.canWrite = false;
    assert.equal(app.expires, 0);
    assert.equal(app.recordSearch, '');
    assert.equal(app.state.detailContext, null);
    assert.equal(app.state.records.rows, undefined);
    assert.equal(app.state.deviceInfo.devices, undefined);
    assert.equal(app.state.settings.enabled, undefined);
    assert.equal(app.captureDraft.interface, undefined);
    assert.equal(h.timers.size, 0);
    assert.ok(!h.tick());
    assert.match(h.root.html, /只读会话/);
    assert.doesNotMatch(h.root.html, /private\.example|private-device|data-fl-access=|data-fl-action="export/);
    await app.readDetails('csv');
    await app.action('export-ndjson');
    app.canWrite = true;
    tick?.();
    h.visibility(false);
    await flush();
    assert.equal(reads, before, 'restoring permission automatically read data');
    assert.equal(h.downloads.length, 0);
    assert.deepEqual(api.commands, []);
    await app.action('refresh');
    assert.ok(reads > before);
    assert.doesNotMatch(h.root.html, /只读会话/);
    app.destroy();
  }
  const late = deferred(), h = harness('unknown', { remaining: 120 });
  await flush();
  h.api.records = () => late.promise;
  const reading = h.app.action('export');
  await flush();
  h.app.canWrite = false;
  h.app.canWrite = true;
  late.resolve({ rows: [{ host: 'private.example' }] });
  await reading;
  assert.equal(h.downloads.length, 0);
  assert.equal(h.app.state.records.rows, undefined);
  assert.match(h.root.html, /只读会话/);
  h.app.destroy();
}

async function checkPrivacyState() {
  // Full refresh failures need a complete retry, including after first load.
  const first = harness('capture', { status() { throw new Error('initial read'); } });
  await flush();
  assert.match(first.root.html, /状态未知/);
  assert.match(first.root.html, /data-fl-action="capture-start" disabled/);
  await first.app.action('capture-start');
  first.api.status = () => ({ online: true });
  await first.poll();
  assert.match(first.root.html, /状态未知/);
  assert.doesNotMatch(first.root.html, /initial read|未保存逐条记录/);
  first.api.status = () => ({ online: true, detail_left: 90 });
  await first.poll();
  assert.match(first.capture.innerHTML, /已开启/);
  first.api.status = () => ({ online: false, detail_left: 0 });
  await first.app.action('refresh');
  assert.match(first.root.html, /状态未知/);
  assert.doesNotMatch(first.root.html, /已关闭|未保存逐条记录/);
  assert.match(first.root.html, /data-fl-action="capture-start" disabled/);
  await first.app.action('capture-start');
  assert.deepEqual(first.api.commands, []);
  assert.equal(first.api.reads, 0);
  first.app.destroy();

  const calls = [];
  const h = harness('capture', {
    remaining: 120,
    settings() { calls.push('settings'); return { enabled: true, interface: 'br-lan' }; },
    interfaces() { calls.push('interfaces'); return {}; },
    policy() { calls.push('policy'); return { installed: true }; },
    status() { calls.push('status'); return { online: true, detail_left: this.remaining }; }
  });
  const { app, api, capture, notice } = h;
  await flush();
  const status = api.status, renders = h.repaintCount();
  assert.deepEqual(calls.splice(0), ['status', 'settings', 'interfaces', 'policy']);
  assert.match(capture.innerHTML, /已开启/);
  const uncertain = () => {
    assert.match(capture.innerHTML, /状态未知/);
    assert.match(capture.innerHTML, /data-fl-action="capture-start" disabled/);
    assert.doesNotMatch(capture.innerHTML, /已关闭|未保存逐条记录|已开启|续至|status active/);
    assert.equal(app.expires, 0);
    assert.equal(app.state.records.rows, undefined);
    assert.equal(app.recordSearch, '');
    app.exportRows('csv');
    assert.equal(h.downloads.length, 0);
  };
  app.state.records.rows = [{ host: 'sensitive.example' }];
  app.recordSearch = 'sensitive';
  api.status = () => Promise.reject(new Error('transport'));
  await h.poll();
  uncertain();
  await app.action('capture-start');
  assert.match(notice.textContent, /transport/);
  api.status = status;
  await h.poll();
  assert.deepEqual(calls, ['status']);
  assert.match(capture.innerHTML, /已开启/);
  assert.equal(notice.textContent, '');
  assert.equal(h.repaintCount(), renders, 'a polling failure replaced the settings form');
  assert.doesNotMatch(h.root.html, /明细默认关闭/);
  assert.deepEqual(api.commands, []);

  for (const snapshot of [null, {}, { online: false, detail_left: 0 }, { online: false, detail_left: 10 },
    { online: true, detail_left: '0' }, { online: true, detail_left: 604801 }]) {
    api.status = () => snapshot;
    await h.poll();
    uncertain();
    api.status = status;
    await h.poll();
    assert.match(capture.innerHTML, /已开启/);
  }
  api.status = () => { throw new Error('transient'); };
  await h.poll();
  api.status = status;
  await app.action('refresh');
  assert.doesNotMatch(h.root.html, /transient/);
  assert.equal(notice.textContent, '');
  api.status = () => Promise.reject(new Error('another failure'));
  await h.poll();
  app.state.notice = 'other notification';
  api.status = status;
  await h.poll();
  assert.equal(notice.textContent, 'other notification');

  const detail = api.detail;
  api.detail = () => Promise.reject(new Error('lost response'));
  await app.action('capture-start');
  uncertain();
  await h.poll();
  assert.match(capture.innerHTML, /已开启/);
  assert.equal(notice.textContent, '');
  await app.action('capture-stop');
  assert.match(capture.innerHTML, /停止尚未确认/);
  assert.match(capture.innerHTML, /data-fl-action="capture-start" disabled/);
  assert.doesNotMatch(capture.innerHTML, /续至/);
  await app.action('capture-start');
  assert.equal(app.stopRequested, true);
  api.status = () => Promise.reject(new Error('unreachable'));
  await app.action('refresh');
  assert.match(h.root.html, /停止尚未确认/);
  assert.match(h.root.html, /data-fl-action="capture-stop">/);
  await app.action('capture-stop');
  assert.match(notice.textContent, /lost response/);
  api.status = status;
  await app.action('refresh');
  assert.match(capture.innerHTML, /停止尚未确认/);
  api.status = () => ({ online: false, detail_left: 0 });
  await h.poll();
  assert.match(capture.innerHTML, /停止尚未确认/);
  assert.match(capture.innerHTML, /data-fl-action="capture-stop">/);
  api.detail = detail;
  await app.action('capture-stop');
  await h.advance(2100);
  assert.match(capture.innerHTML, /停止尚未确认/);
  assert.doesNotMatch(notice.textContent, /已停止并清空/);
  api.status = status;
  api.remaining = 0;
  await h.poll();
  assert.match(capture.innerHTML, /已关闭/);
  assert.equal(notice.textContent, '');
  await app.action('capture-start');
  await h.advance(2100);
  uncertain();
  api.remaining = 30;
  await h.poll();
  assert.match(capture.innerHTML, /已开启/);
  assert.deepEqual(api.commands, [0, 604800]);
  assert.equal(api.reads, 0, 'the capture page fetched private records');
  app.destroy();
}

async function checkGaps() {
  const legacy = { client: '192.0.2.20', dst: '203.0.113.25', proto: 'tcp', port: 443,
    sport: 50000, id: 0, reason: 'no_evidence', evidence: 'none', host: '', flows: 1 };
  const blank = { ...legacy, sport: 50001, gap: '' };
  const handshake = { ...legacy, sport: 50002, gap: 'no_syn_ack' };
  const again = { ...handshake, sport: 50003 };
  const midstream = { ...legacy, sport: 50004, gap: 'midstream' };
  const rows = [legacy, blank, handshake, midstream, again];
  for (const gap of ['udp_443', 'udp_53', 'udp_other', 'stun_binding', 'turn_control', 'tcp_other', 'midstream',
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
  const udp = { ...legacy, proto: 'udp', port: 3478, reason: 'no_endpoint_rule', gap: 'udp_other' };
  const stun = { ...udp, gap: 'stun_binding' }, turn = { ...udp, gap: 'turn_control' };
  const dot = { ...legacy, port: 853, gap: 'no_host' };
  const protocols = [udp, stun, turn, dot];
  for (const [row, label] of [[udp, '疑似 STUN/TURN'], [stun, 'STUN Binding 请求'],
    [turn, 'TURN 控制请求'], [dot, '疑似 DoT']]) {
    assert.equal(model.protocolLabel(row), label);
    assert.deepEqual(model.matchRecords(protocols, 'unknown', label), [row]);
    assert.ok(app.recordTable([row]).includes(label));
    assert.equal(model.protocolLabel({ ...row, reason: 'count_only' }), '');
    assert.equal(model.protocolLabel({ ...row, id: 2003 }), '');
  }
  assert.equal(model.protocolLabel({ ...udp, proto: 'tcp' }), '');
  assert.equal(model.protocolLabel({ ...dot, proto: 'udp' }), '');
  const noProof = { ...udp, protocol: '', protocol_confidence: '' };
  assert.equal(model.protocolLabel(noProof), '');
  assert.doesNotMatch(app.recordTable([noProof]), /STUN|TURN/);
  assert.deepEqual(model.matchRecords([noProof], 'all', 'STUN'), []);
  const publicDns = { ...udp, dst: '223.5.5.5', port: 53, id: 2002, name: '阿里云公共 DNS',
    protocol: 'dns', protocol_confidence: 'port_hint', evidence: 'endpoint', reason: 'none', gap: '' };
  const software = { ...udp, id: 1005, name: 'Tailscale', protocol: 'stun_binding',
    protocol_confidence: 'header', evidence: 'stun_software', reason: 'none', gap: '' };
  const disco = { ...software, port: 41641, protocol: 'tailscale_disco', evidence: 'disco_magic' };
  const verified = [publicDns, software, disco];
  for (const [row, label, query] of [
    [publicDns, '疑似 DNS', '223.5.5.5 port_hint 服务端点'],
    [software, 'STUN Binding 请求', '软件标识 stun_software header'],
    [disco, 'Tailscale 发现', 'disco_magic 报文标识 tailscale_disco']
  ]) {
    assert.equal(model.protocolLabel(row), label);
    assert.equal(model.protocolLabel({ ...row, reason: 'count_only' }), '');
    assert.deepEqual(model.matchRecords(verified, 'known', query), [row]);
    assert.deepEqual(model.matchRecords(verified, 'unknown', query), []);
    assert.ok(app.recordTable([row]).includes(label));
    assert.ok(app.recordTable([row]).includes(model.evidence(row.evidence)));
    const exported = JSON.parse(model.serialize([row], 'ndjson'));
    for (const key of ['dst', 'protocol', 'protocol_confidence', 'evidence', 'id'])
      assert.equal(exported[key], row[key]);
    assert.ok(model.serialize([row], 'csv').includes('"' + row.protocol + '","' + row.protocol_confidence + '"'));
  }
  assert.deepEqual(model.repeatedUnknown([noProof, { ...noProof, protocol: 'stun_binding',
    protocol_confidence: 'header' }]), []);
  assert.doesNotMatch(app.recordTable([stun, turn]), /疑似|无证据/);
  assert.doesNotMatch(app.recordTable([udp, dot]), /协议头匹配|DoH/);
  assert.deepEqual(model.repeatedUnknown(protocols), []);
  assert.deepEqual(model.serialize(protocols, 'ndjson').trim().split('\n')
    .map(line => JSON.parse(line).gap), ['udp_other', 'stun_binding', 'turn_control', 'no_host']);
  assert.doesNotMatch(model.serialize(protocols, 'csv'), /疑似/);
  api.remaining = 30;
  api.rows = [...rows, { ...legacy, gap: '<future>' }, stun, stun, dot, dot];
  await tab('unknown');
  const page = app.unknown();
  assert.match(page, /data-fl-action="export-ndjson"/);
  const [summary, table] = page.split('id="fl-records-table"');
  for (const section of [summary, table]) {
    assert.match(section, /STUN Binding 请求/);
    assert.match(section, /疑似 DoT/);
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
  assert.equal(csv[0], 'client,dst,sport,port,proto,host,id,name,reason,evidence,flows,up_bytes,down_bytes,last,gap,protocol,protocol_confidence');
  assert.equal(csv.length, 3);
  assert.match(csv[1], /"50002".*"no_evidence".*"no_syn_ack"(?:,""|$)/);
  assert.match(csv[2], /"50003".*"no_evidence".*"no_syn_ack"(?:,""|$)/);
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

async function checkPages() {
  const hour = 1800000000;
  const hours = [[hour, 121, 7, '9223372036854775807', '2', '3', '4'],
    [hour - 7200, 110, 5, '1', '2', '3', '4']];
  assert.deepEqual(model.hourSummary(hours).totals, [231n, 12n, 9223372036854775808n, 4n, 6n, 8n]);
  for (const invalid of [null, [...hours].reverse(), [hours[0], hours[0]], [hours[0].slice(1)],
    [[hour, 1, 2, '-1', 4, 5, 6]], [[hour + 1, 1, 2, 3, 4, 5, 6]],
    [hours[0], [hour - 168 * 3600, 1, 2, 3, 4, 5, 6]], Array(169).fill(hours[0])])
    assert.equal(model.hourSummary(invalid), null);
  const status = { online: true, detail_paging: true, detail_epoch: 'window1', detail_capacity: 1024,
    device_epoch: 'run1', interface: 'br-lan', detail_count: 551, detail_left: 60 };
  const data = Array.from({ length: status.detail_count }, (_, i) => ({
    client: '192.0.2.10', dst: '198.51.100.5', port: 443, sport: 50000 + i, proto: 'tcp',
    host: i === 0 ? 'oldest.example' : i % 2 ? 'work.example' : 'test.example',
    seq: String(9007199254740993n + BigInt(i)), id: i % 2, reason: i % 2 ? 'none' : 'no_rule',
    evidence: 'tls_sni', flows: 1
  }));
  const requests = [];
  function recordsPage(cursor, limit, scope, ids, clients, query) {
    requests.push([cursor, limit, scope, ids, clients, query]);
    const forward = cursor === 'oldest' || cursor.startsWith('a');
    const offset = !cursor || cursor === 'oldest' ? 0 : +cursor.slice(1);
    const list = model.matchRecords(forward ? data : data.slice().reverse(), scope, query);
    const rows = list.slice(offset, offset + limit), next = offset + rows.length;
    return { ok: true, rows, capacity: status.detail_capacity, total: data.length, epoch: status.detail_epoch,
      ...(!cursor ? { resume: 'd0', hours } : {}),
      evicted: 1234, gap: false, next: next < list.length ? (forward ? 'a' : 'd') + next : '' };
  }
  const h = harness('unknown', { status: () => ({ ...status }), records_page: recordsPage });
  const { app, api, downloads } = h;
  await flush();
  assert.deepEqual(requests, [['', 32, 'all', '', '', '']]);
  assert.equal(app.state.records.rows.length, 32);
  assert.match(app.unknown(), /当前保留 551 \/ 1,024 条 · 已覆盖 1,234 条/);
  assert.match(app.unknown(), /data-fl-action="page-prev" disabled/);
  assert.match(app.unknown(), /data-fl-action="page-next">/);
  const first = app.state.records.rows[0];
  const summary = app.state.records.hours;
  assert.match(app.unknown(), /全网小时统计/);
  assert.match(app.unknown(), /231 条/);
  await app.action('page-next');
  assert.equal(app.state.records.rows[0], data[data.length - 33]);
  assert.equal(app.state.records.hours, summary);
  assert.equal(requests[1][0], 'd32');
  await h.poll();
  assert.equal(requests.length, 2, 'poll jumped away from an older page');
  await app.action('page-prev');
  assert.equal(requests[2][0], 'd0', 'return to the original snapshot');
  assert.equal(app.state.records.hours, summary);
  assert.equal(app.state.records.rows[0], first);
  await app.action('export-ndjson');
  const exported = (await downloads[0].text()).trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(exported.map(r => r.sport), data.map(r => r.sport).reverse());
  assert.deepEqual(requests[3], ['oldest', 64, 'all', '', '', '']);
  assert.equal(app.state.records.rows[0], first);
  app.recordMode = 'unknown';
  app.recordSearch = '  oldest.example   无匹配规则 ';
  await app.searchPages(null, true);
  assert.deepEqual(requests.at(-1), ['', 32, 'unknown', '', '', 'oldest.example 无匹配规则']);
  assert.equal(app.state.records.rows[0], data[0]);
  assert.equal(app.state.records.rows.length, 1);
  await app.action('export');
  assert.match(await downloads[1].text(), /oldest\.example/);
  assert.doesNotMatch(await downloads[1].text(), /work\.example/);
  const narrow = () => recordsPage('', 32, 'unknown', '', '', 'oldest.example');
  let scans = 0;
  api.records_page = () => ++scans === 5 ? narrow() : { ...narrow(), rows: [], next: 'scan' + scans };
  await app.searchPages(null, true);
  assert.equal(scans, 4);
  assert.match(app.unknown(), /继续查找/);
  await app.action('page-next');
  assert.equal(app.state.records.rows[0], data[0]);
  app.recordSearch = '例'.repeat(86);
  await app.searchPages(null, true);
  assert.match(app.unknown(), /256 字节/);
  assert.equal(scans, 5);
  app.recordMode = 'all';
  app.recordSearch = '';
  api.records_page = recordsPage;
  await app.searchPages(null, true);
  api.records_page = (cursor, ...args) => !cursor || cursor === 'oldest' ? recordsPage(cursor, ...args) :
    { ok: false, error: 'stale' };
  await app.action('page-next');
  assert.equal(app.state.records.rows[0], first);
  assert.match(app.unknown(), /原快照已释放，已返回最新一页/);
  assert.equal(app.state.records.cursors.length, 0);
  await app.action('export');
  assert.equal(downloads.length, 2);
  assert.match(h.notice.textContent, /导出快照已释放/);
  assert.equal(app.state.records.rows[0], first);
  assert.ok(app.state.records.hours);
  api.records_page = (cursor, ...args) => cursor === 'oldest' ? recordsPage(cursor, ...args) :
    { ok: false, error: 'gap' };
  await app.action('export');
  assert.equal(downloads.length, 2);
  assert.match(h.notice.textContent, /已取消导出/);
  await app.action('page-next');
  assert.match(app.unknown(), /有记录被覆盖/);
  assert.equal(app.state.records.rows.length, 0);
  api.records_page = (cursor, ...args) => {
    const result = recordsPage(cursor, ...args);
    if (cursor === 'a64') result.rows[0] = data[63];
    return result;
  };
  await app.action('refresh');
  await app.action('export-ndjson');
  const unique = (await downloads[2].text()).trim().split('\n').map(line => JSON.parse(line).sport);
  assert.equal(new Set(unique).size, unique.length);
  api.records_page = () => ({ ...narrow(), next: 'loop' });
  await app.action('export');
  assert.equal(downloads.length, 3);
  assert.match(h.notice.textContent, /分页游标重复/);
  assert.equal(app.state.records.rows, undefined);
  api.records_page = recordsPage;
  await app.action('refresh');
  const pending = deferred();
  api.records_page = (cursor, ...args) => cursor === 'oldest' ? recordsPage(cursor, ...args) : pending.promise;
  const delayed = app.action('export');
  await flush();
  const job = app.pagingJob;
  assert.equal(job.rows.length, 64);
  app.canWrite = false;
  assert.equal(job.rows.length, 0);
  assert.equal(app.state.records.hours, undefined);
  pending.resolve(narrow());
  await delayed;
  assert.equal(downloads.length, 3);
  assert.equal(api.reads, 0, 'paged reads must never fall back to a truncated legacy export');
  app.destroy();
}

async function main() {
  await checkCapturePolling();
  await checkRevocation();
  await checkPrivacyState();
  await checkGaps();
  await checkPages();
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
  assert.match(app.unknown(), /data-fl-action="export" disabled/);
  assert.match(app.unknown(), /data-fl-action="export-ndjson" disabled/);
  await app.action('export');
  await app.action('export-ndjson');
  assert.equal(downloads.length, 1);
  assert.ok(!app.state.records.rows);
  await h.poll();
  assert.doesNotMatch(app.unknown(), /data-fl-action="export(-ndjson)?" disabled/);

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
