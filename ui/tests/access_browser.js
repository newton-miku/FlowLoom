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
const demo = pathToFileURL(path.resolve(__dirname, '../index.html')).href;

async function check(page, width) {
  await page.goto(demo);
  await page.waitForSelector('[data-fl-device]:visible');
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
  if (width < 841) assert.match(await dialog.locator('.fl-record-hint').innerText(), /左右滑动/);
  assert.equal(await table.locator('thead th').count(), 7);
  assert.equal(await table.locator('tbody tr').count(), 17);
  assert.equal(await table.locator('tbody tr').filter({ hasText: '50005' }).locator('strong').innerText(), '203.0.113.48');
  const search = dialog.locator('[data-fl-access-search]');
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
  assert.ok(await category.evaluateAll(items => items.every(x => x.offsetHeight >= 44)));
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
  if (width < 600) {
    const wrap = page.locator('.fl-donut-legend');
    assert.equal(await wrap.evaluate(el => getComputedStyle(el).overflowY), 'auto');
  }
  await page.locator('[data-fl-tab="services"]').click();
  await page.locator('tr[data-fl-access-key="2001"] td').last().click();
  assert.equal(await app.locator('tbody tr').count(), 3);
  assert.match(await app.innerText(), /119\.29\.29\.29/);
  assert.doesNotMatch(await app.innerText(), /223\.5\.5\.5/);
  await page.keyboard.press('Escape');
  await page.locator('[data-fl-devices] [data-fl-access] .fl-device-volume').first().click();
  assert.equal(await dialog.locator('.fl-address-row').count(), 3);
  await page.keyboard.press('Escape');
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, offline: true });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (/^https?:/.test(request.url())) errors.push(request.url()); });
      await check(page, width);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log('Browser access dialogs, keyboard focus, filtering and donut layout passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
