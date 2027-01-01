// SPDX-License-Identifier: GPL-2.0-only
// Browser smoke test for access dialogs, focus restoration and stable donut layout.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(require.resolve('playwright-core', {
  paths: [__dirname, path.resolve(__dirname, '../build')]
}));

const executablePath = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'
].find(file => fs.existsSync(file));
// Keep a browser regression for the non-paged v1 response as well.
const demo = pathToFileURL(path.resolve(__dirname, '../index.html')).href + '?legacy';

async function checkColumns(table) {
  assert.deepEqual((await table.locator('thead th').allTextContents()).slice(0, 3),
    ['域名 / 目标 IP', '协议 / 目标端口', '客户端']);
  assert.ok(await table.evaluate(el => {
    const right = el.getBoundingClientRect().left + el.clientLeft + el.clientWidth;
    return [...el.querySelectorAll('tr')].every(row => [...row.cells].slice(0, 2).every(cell =>
      cell.getBoundingClientRect().right <= right + 1 && cell.scrollWidth <= cell.clientWidth + 1));
  }), 'Destination and protocol must be readable before swiping');
}

async function checkFocus(root) {
  const result = await root.evaluate(async el => {
    const app = el._flowloom, original = app.api.status, live = await original();
    const changes = {};
    app.api.status = () => ({ ...live, ...changes });
    const check = async (selector, update) => {
      const before = el.querySelector(selector);
      before.focus();
      Object.assign(changes, update);
      await app.refresh();
      return document.activeElement.matches(selector) &&
        document.activeElement.dataset.flAccessKey === before.dataset.flAccessKey;
    };
    const swap = (rows, a, b) => {
      const out = structuredClone(rows);
      for (const field of ['up_bytes', 'down_bytes'])
        [out[a][field], out[b][field]] = [out[b][field], out[a][field]];
      return out;
    };
    const service = '.fl-app-rank[data-fl-access-key="1015"]';
    const moved = await check(service, { services: swap(live.services,
      live.services.findIndex(x => x.id === 1015), live.services.findIndex(x => x.id === 1039)) });
    const rank = el.querySelector(service + ' .fl-rank-index').textContent;
    const device = await check('.fl-device-rank[data-fl-access-key="02:00:00:00:00:01"]',
      { devices: swap(live.devices, 1, 2) });
    const legend = await check('.fl-donut-item[data-fl-access="category"]');
    const coverage = await check('.fl-metric[data-fl-access="unknown"]');
    // During an in-flight request, keyboard focus can leave the LuCI view.
    const outside = document.body.appendChild(document.createElement('button'));
    el.querySelector(service).focus();
    const refresh = app.refresh();
    outside.focus();
    await refresh;
    const left = document.activeElement === outside;
    outside.remove();
    const offline = await check(service, { online: false });
    changes.online = true;
    await app.refresh();
    const changedEpoch = await check(service, { device_epoch: 'new-run' });
    const changedInterface = await check(service, { interface: 'br-test' });
    const missing = await check(service, { services: [] });
    const redirected = document.activeElement.hasAttribute('data-fl-access');
    changes.devices = [{ up_bytes: '3', down_bytes: '7', flows: 1 }];
    await app.refresh();
    const anonymous = await check('.fl-device-rank[data-fl-access-key="row:0"]');
    app.api.status = original;
    await app.refresh();
    return { moved, rank, device, legend, coverage, left, offline, changedEpoch, changedInterface, missing, redirected, anonymous };
  });
  assert.deepEqual(result, { moved: true, rank: '2', device: true, legend: true, coverage: true,
    left: true, offline: false, changedEpoch: false, changedInterface: false, missing: false,
    redirected: false, anonymous: false });
}

async function checkRecordRefresh(page, width) {
  await page.locator('[data-fl-tab="unknown"]').click();
  const table = page.locator('#fl-records-table .fl-access-table');
  await table.waitFor();
  await checkColumns(table);
  await table.focus();
  const offset = await table.evaluate(el => { el.scrollLeft = 331; return el.scrollLeft; });
  if (width < 600) assert.equal(offset, 331);
  const root = page.locator('.fl-root');
  await root.evaluate(async el => {
    const app = el._flowloom, data = structuredClone(await app.api.records());
    data.rows[0].host = 'refreshed.example.net';
    Object.assign(data.rows[1], {
      host: '', proto: 'udp', port: 3478, gap: 'stun_binding', reason: 'no_endpoint_rule', evidence: 'none'
    });
    app.api.records = () => data;
    await app.readDetails();
  });
  assert.deepEqual(await table.evaluate(el => [el === document.activeElement, el.scrollLeft]), [true, offset]);
  assert.equal(await table.locator('tbody strong').first().textContent(), 'refreshed.example.net');
  const hint = table.locator('tbody td:nth-child(2) small').filter({ hasText: 'STUN Binding 请求' });
  assert.equal(await hint.evaluate(el => {
    const end = document.createRange();
    end.setStart(el.firstChild, el.firstChild.length - 2);
    end.setEnd(el.firstChild, el.firstChild.length);
    return end.getClientRects().length;
  }), 1, 'Keep both characters of 请求 on the same line');
  const search = page.locator('[data-fl-record-search]');
  await search.fill('refreshed.example.net');
  await root.evaluate(el => el._flowloom.readDetails());
  assert.ok(await search.evaluate(el => el === document.activeElement));
  assert.equal(await table.locator('tbody tr').count(), 1);
  await root.evaluate(async el => {
    await el._flowloom.api.detail(0);
    await el._flowloom.readDetails();
  });
  assert.equal(await table.count(), 0);
  assert.equal(await search.inputValue(), '');
  assert.doesNotMatch(await root.innerText(), /refreshed\.example\.net/);
}

async function check(page, width) {
  await page.goto(demo);
  await page.waitForSelector('[data-fl-device]:visible');
  await checkFocus(page.locator('.fl-root'));
  const before = await page.locator('.fl-donut-layout').boundingBox();
  assert.ok(before && before.height >= 230, 'stable donut card height');
  const trigger = page.locator('[data-fl-device]:visible').first();
  const key = await trigger.getAttribute('data-fl-device');
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '设备详情' });
  await dialog.waitFor({ state: 'visible' });
  assert.equal(await dialog.locator('[data-fl-access-close]:focus').count(), 1);
  assert.equal(await dialog.locator('.fl-address-row').count(), 3);
  const table = dialog.locator('.fl-access-table');
  await table.waitFor();
  await checkColumns(table);
  if (width < 841) assert.match(await dialog.locator('.fl-record-hint').innerText(), /左右滑动/);
  assert.equal(await table.locator('thead th').count(), 7);
  assert.equal(await table.locator('tbody tr').count(), 17);
  assert.equal(await table.locator('tbody tr').filter({ hasText: '50005' }).locator('strong').innerText(), '203.0.113.48');
  const search = dialog.locator('[data-fl-access-search]');
  const host = 'release-assets.githubusercontent.com';
  await search.fill(host);
  const row = table.locator('tbody tr');
  assert.equal(await row.count(), 1);
  const hostname = row.locator('strong');
  assert.equal(await hostname.evaluate(el => {
    const suffix = document.createRange();
    suffix.setStart(el.lastChild, el.lastChild.length - 3);
    suffix.setEnd(el.lastChild, el.lastChild.length);
    return suffix.getClientRects().length;
  }), 1, 'Keep the last three letters of .com on one line');
  assert.equal(await hostname.evaluate(el => {
    const selection = getSelection();
    selection.selectAllChildren(el);
    const text = selection.toString();
    selection.removeAllRanges();
    return text;
  }), host);
  assert.match(await row.locator('td').nth(1).innerText(), /TCP \/ 443\s*源端口 50302/);
  assert.equal(await row.locator('td').nth(2).innerText(), '2001:db8:10::10');
  const [download] = await Promise.all([page.waitForEvent('download'),
    dialog.locator('[data-fl-action="access-ndjson"]').click()]);
  assert.equal(JSON.parse(fs.readFileSync(await download.path(), 'utf8').trim()).host, host);
  await search.fill('assets.example.net');
  assert.equal(await table.locator('tbody tr').count(), 2);
  await search.fill('192.0.2.10');
  const positions = () => dialog.evaluate(el => {
    const input = el.querySelector('[data-fl-access-search]');
    return [el.scrollTop, el.querySelector('.fl-access-table').scrollTop,
      input.value, input === document.activeElement, input.selectionStart];
  });
  await dialog.evaluate(el => {
    el.scrollTop = 26;
    el.querySelector('.fl-access-table').scrollTop = 52;
    el.querySelector('[data-fl-access-search]').setSelectionRange(2, 4);
  });
  const baseline = await positions();
  assert.equal(baseline[3], true);
  assert.ok(baseline[1] > 0);
  await page.locator('.fl-root').evaluate(el => el._flowloom.refresh());
  assert.deepEqual(await positions(), baseline);
  await search.fill('assets.example.net');
  for (const format of ['csv', 'ndjson']) {
    const [download] = await Promise.all([page.waitForEvent('download'),
      dialog.locator('[data-fl-action="access-' + format + '"]').click()]);
    const payload = fs.readFileSync(await download.path(), 'utf8');
    assert.equal(payload.trim().split('\n').length, format === 'csv' ? 3 : 2);
    assert.match(payload, /assets\.example\.net/);
    assert.doesNotMatch(payload, /images\.example\.net/);
    assert.equal(await search.inputValue(), 'assets.example.net');
  }
  await search.fill('198.51.100.201');
  assert.equal(await dialog.locator('[data-fl-access-rows] tbody tr').count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-fl-device')), key);
  const coverage = page.locator('.fl-metric[data-fl-access="unknown"]');
  await coverage.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: '分类详情' }).waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('.fl-metric[data-fl-access="unknown"]')), true);
  await trigger.click();
  await page.locator('[data-fl-access-close]').click();
  assert.equal(await page.locator('dialog').count(), 0);

  const category = page.locator('.fl-donut-item[data-fl-access]');
  assert.equal(await category.count(), 8);
  assert.ok(await category.evaluateAll(items => items.every(x =>
    x.offsetHeight >= (matchMedia('(pointer: coarse)').matches ? 44 : 30))));
  await category.first().click();
  const categoryDialog = page.getByRole('dialog', { name: '分类详情' });
  await categoryDialog.waitFor({ state: 'visible' });
  assert.ok(await categoryDialog.locator('.fl-access-table').count());
  assert.equal(await categoryDialog.locator('tbody tr').count(), 5);
  await categoryDialog.locator('[data-fl-access-close]').click();
  assert.equal(await page.locator('dialog').count(), 0);
  for (const type of ['other', 'unknown']) {
    const trigger = page.locator('.fl-donut-item[data-fl-access="' + type + '"]');
    await trigger.focus();
    await page.keyboard.press('Space');
    await categoryDialog.locator('.fl-access-table').waitFor();
    const text = await categoryDialog.innerText();
    if (type === 'other') {
      assert.match(text, /119\.29\.29\.29/);
      assert.doesNotMatch(text, /assets\.example\.net|bilibili/);
    } else {
      assert.match(text, /assets\.example\.net/);
      assert.doesNotMatch(text, /119\.29\.29\.29/);
    }
    await page.mouse.click(2, 2);
    assert.equal(await categoryDialog.count(), 0);
    assert.ok(await trigger.evaluate(item => document.activeElement === item));
  }
  const app = page.getByRole('dialog', { name: '应用详情' });
  for (const [id, count] of [[1015, 3], [1039, 3], [1001, 3], [1027, 2], [1014, 2]]) {
    await page.locator('.fl-app-rank[data-fl-access-key="' + id + '"] .fl-rank-total').click();
    await app.locator('tbody tr').first().waitFor();
    assert.equal(await app.locator('tbody tr').count(), count);
    await page.keyboard.press('Escape');
  }
  const wrap = page.locator('.fl-donut-legend');
  assert.equal(await wrap.evaluate(el => el.scrollHeight <= el.clientHeight &&
    !/auto|scroll/.test(getComputedStyle(el).overflowY)), true);
  await page.locator('[data-fl-tab="services"]').click();
  await page.locator('tr[data-fl-access-key="2001"] td').last().click();
  assert.equal(await app.locator('tbody tr').count(), 3);
  assert.match(await app.innerText(), /119\.29\.29\.29/);
  assert.doesNotMatch(await app.innerText(), /223\.5\.5\.5/);
  await page.keyboard.press('Escape');
  await page.locator('[data-fl-devices] [data-fl-access] .fl-device-volume').first().click();
  assert.equal(await dialog.locator('.fl-address-row').count(), 3);
  await page.keyboard.press('Escape');
  await checkRecordRefresh(page, width);
}

async function checkPaging(page) {
  await page.goto(demo.split('?')[0]);
  await page.locator('[data-fl-tab="unknown"]').click();
  const next = page.locator('[data-fl-action=page-next]');
  const prev = page.locator('[data-fl-action=page-prev]');
  const table = page.locator('#fl-records-table tbody tr');
  await table.first().waitFor();
  assert.equal(await table.count(), 32);
  const hours = page.locator('.fl-hour-card');
  const summary = await hours.innerText();
  assert.match(summary, /全网小时统计/);
  assert.equal(await hours.locator('.fl-hour-plot > i').count(), 24);
  assert.ok(await hours.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
    el.querySelector('.fl-hour-plot > i > i').getBoundingClientRect().height > 0));
  await next.focus();
  await page.keyboard.press('Enter');
  assert.equal(await table.count(), 8);
  assert.equal(await hours.innerText(), summary);
  assert.equal(await next.isDisabled(), true);
  assert.equal(await prev.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.equal(await table.count(), 32);
  const [download] = await Promise.all([page.waitForEvent('download'),
    page.locator('[data-fl-action=export-ndjson]').click()]);
  const rows = fs.readFileSync(await download.path(), 'utf8').trim().split('\n').map(x => JSON.parse(x));
  assert.equal(rows.length, 40);
  assert.equal(rows.at(-1).sport, 50706);
  const search = page.locator('[data-fl-record-search]');
  await search.fill('缺少证据 midstream');
  await page.waitForFunction(() => document.querySelectorAll('#fl-records-table tbody tr').length === 2);
  assert.equal(await hours.innerText(), summary);
  assert.equal(await search.evaluate(el => el === document.activeElement), true);
  assert.equal(await page.locator('[data-fl-page-status]').innerText().then(t => t.includes('正在准备导出')), false);
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    for (const width of [320, 390, 1440]) for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme, offline: true });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
      await check(page, width);
      await checkPaging(page);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log('Browser access dialogs, keyboard focus, filtering and donut layout passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
