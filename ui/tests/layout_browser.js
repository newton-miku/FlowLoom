// SPDX-License-Identifier: GPL-2.0-only
// Optional offline regression. Install playwright-core in ui/build or the project.
// CHROME_PATH selects a local executable. FLOWLOOM_SCREENSHOTS names an output directory.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(require.resolve('playwright-core', {
  paths: [__dirname, path.resolve(__dirname, '../build')]
}));
const demo = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const screenshots = process.env.FLOWLOOM_SCREENSHOTS;
const executablePath = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(p => fs.existsSync(p));

// Reuse the demo payload, but let the real renderer start with a pending status RPC.
// Replace the mount node as well as destroying the demo to isolate its listeners.
async function mount(native) {
  const old = document.getElementById('app');
  const api = old._flowloom.api;
  const live = await api.status();
  const service = live.services[0];
  const single = {
    ...live, services: [service], reasons: [], rates: [],
    devices: [{ ...service, client: '192.0.2.1' }],
    stats: { ...live.stats, flows: service.flows, known: service.flows, unknown: 0,
      accounted_up_bytes: service.up_bytes, accounted_down_bytes: service.down_bytes,
      unknown_up_bytes: '0', unknown_down_bytes: '0' }
  };
  const long = structuredClone(single);
  long.services[0].name = '应用'.repeat(120);
  long.devices[0].client = 'a'.repeat(240);
  long.interface = 'br-' + 'x'.repeat(100);
  long.stats.packets = '18446744073709551615';
  const count = { ...live, mode: 'count', services: [], reasons: [],
    stats: { ...live.stats, known: 0, unknown: live.stats.flows,
      unknown_up_bytes: live.stats.accounted_up_bytes,
      unknown_down_bytes: live.stats.accounted_down_bytes } };
  const empty = { ...live, services: [], devices: [], rates: [], reasons: [],
    stats: Object.fromEntries(Object.keys(live.stats).map(k => [k, 0])) };
  const states = { live, single, long, empty, offline: { online: false }, count, recovered: live };
  old._flowloom.destroy();
  const root = document.createElement('div');
  if (!native) root.id = old.id;
  old.replaceWith(root);
  let resolveFirst;
  const first = new Promise(resolve => { resolveFirst = resolve; });
  let current = 'loading';
  const app = window.FlowLoomUI.mount(root, { ...api, status() {
    if (current === 'loading') return first;
    if (current === 'failure') return Promise.reject(new Error('Simulated RPC failure'));
    return states[current];
  } }, native ? { page: 'overview', url: name => '#' + name } : { demo: true })._flowloom;
  window.showState = async state => {
    current = state;
    if (state === 'live') resolveFirst(live);
    else if (state !== 'loading') await app.refresh();
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (!!app.failed !== (state === 'failure') || app.state.loading !== (state === 'loading'))
      throw new Error('Unexpected RPC state for ' + state);
  };
}

async function measure(state) {
  await window.showState(state);
  const main = document.querySelector('.fl-main');
  if (!main) throw new Error('Missing dashboard during ' + state);
  const cards = [...main.querySelectorAll('.fl-metric, .fl-card')];
  function rect(el) {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  }
  const overflow = [document.documentElement, main, ...cards].filter(el =>
    el.scrollWidth > el.clientWidth + 1).map(el => [el.className, el.clientWidth, el.scrollWidth]);
  return {
    overflow,
    cards: cards.map(rect),
    metrics: main.querySelectorAll('.fl-metric').length,
    skeleton: [...main.querySelectorAll('.fl-skeleton')].some(el => rect(el).width > 0),
    donut: [...main.querySelectorAll('.fl-donut')].some(el => rect(el).width > 0),
    icons: [...main.querySelectorAll('.fl-app-icon')].map(rect)
  };
}

async function checkDeviceDetails(page, name) {
  // Some LuCI themes create a containing block for fixed-position descendants.
  // The native dialog must still fit the viewport after scrolling to the rank.
  await page.locator('.fl-root').evaluate(el => { el.style.backdropFilter = 'blur(1px)'; });
  const trigger = page.locator('[data-fl-device]:visible').first();
  const dialog = page.getByRole('dialog', { name: '设备详情' });
  const key = await trigger.getAttribute('data-fl-device');
  await trigger.focus();
  const positions = () => page.locator('.fl-main .fl-metric, .fl-main .fl-card, [data-fl-devices] [data-fl-device]:visible').evaluateAll(
    cards => cards.map(card => card.getBoundingClientRect().y + window.scrollY));
  const baseline = await positions();
  await page.keyboard.press('Enter');
  assert.ok(await dialog.isVisible(), name + ' keyboard open');
  assert.equal(await dialog.locator('[data-fl-device-close]:focus').count(), 1, name + ' dialog focus');
  assert.deepEqual(await positions(), baseline, name + ' opening dialog moved cards');
  assert.ok(await dialog.evaluate(el => {
    const { x, y, right, bottom } = el.getBoundingClientRect();
    return x >= 0 && y >= 0 && right <= innerWidth && bottom <= innerHeight &&
      el.scrollWidth <= el.clientWidth + 1;
  }), name + ' dialog exceeds viewport');
  if (screenshots) await page.screenshot({ path: path.join(screenshots, name + '-device.png') });
  await page.setViewportSize({ width: page.viewportSize().width, height: 340 });
  const offset = await dialog.evaluate(el => {
    el.scrollTop = 90;
    return el.scrollTop;
  });
  assert.ok(offset > 0, name + ' dialog cannot scroll in a short viewport');
  await page.locator('.fl-root').evaluate(el => el._flowloom.refresh());
  assert.equal(await dialog.evaluate(el => el.scrollTop), offset, name + ' refresh lost scroll');
  await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 0, name + ' Escape did not close the dialog');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-fl-device')),
    key, name + ' Escape did not restore focus to device');
  await trigger.click();
  await dialog.locator('[data-fl-device-close]').click();
  assert.equal(await dialog.count(), 0, name + ' pointer close');
}

async function checkServices(page, name, native) {
  if (native) {
    // Native LuCI navigation replaces the entire view. Reuse only the offline API.
    await page.locator('.fl-root').evaluate(old => {
      const api = old._flowloom.api;
      old._flowloom.destroy();
      const root = document.createElement('div');
      old.replaceWith(root);
      window.FlowLoomUI.mount(root, api, { page: 'services', url: target => '#' + target });
    });
  } else {
    await page.locator('[data-fl-tab="services"]').click();
  }
  const list = page.locator('[data-fl-devices]');
  const search = list.getByRole('searchbox', { name: '搜索设备' });
  const rows = list.locator('[data-fl-device]:visible');
  const filter = kind => list.locator('[data-fl-link-filter="' + kind + '"]');
  const current = () => list.locator('[data-fl-link-filter][aria-pressed="true"]').getAttribute('data-fl-link-filter');
  const titles = () => rows.locator('.fl-device-heading b').allTextContents();
  await rows.first().waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  assert.equal(await current(), 'all', name + ' initial filter');
  assert.equal(await rows.count(), 8, name + ' total devices');
  assert.equal(await rows.locator('.fl-device-icon svg').count(), 8, name + ' device icons');
  assert.ok(await page.locator('.fl-main .fl-app-icon').count() > 0, name + ' service icons');
  if (screenshots) await page.screenshot({ path: path.join(screenshots, name + '.png'), fullPage: true });
  const layout = await page.evaluate(() => {
    const devices = [...document.querySelectorAll('[data-fl-devices] [data-fl-device]')];
    const containers = [document.documentElement, ...document.querySelectorAll(
      '.fl-main, [data-fl-devices], .fl-device-tools, .fl-device-heading, .fl-device-access'), ...devices];
    const overflow = containers.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className);
    const overlap = devices.some(row => {
      const box = selector => row.querySelector(selector).getBoundingClientRect();
      const title = box('.fl-device-heading'), link = box('.fl-device-access');
      const total = box('.fl-device-volume'), pair = box('.fl-device-pair');
      return row.clientWidth < 600 ?
        title.right > total.left || link.right > pair.left || title.bottom > link.top || total.bottom > pair.top :
        title.right > link.left || link.right > total.left || total.right > pair.left;
    });
    return { overflow, overlap };
  });
  assert.deepEqual(layout, { overflow: [], overlap: false }, name + ' device layout');
  const serviceCard = page.locator('.fl-card').filter({ hasText: '服务结果' });
  const serviceWrap = serviceCard.locator('.fl-table-wrap');
  const serviceTable = serviceWrap.locator('table');
  const serviceRows = serviceTable.locator('tbody tr');
  assert.equal(await serviceTable.locator('thead th').count(), 4, name + ' service columns');
  assert.ok(await serviceRows.count() > 0, name + ' service rows');
  const serviceCells = serviceRows.first().locator('td');
  assert.equal(await serviceCells.count(), 4, name + ' service row cells');
  const serviceText = await serviceCells.allTextContents();
  assert.match(serviceText[0], /哔哩哔哩/);
  assert.match(serviceText[1], /1,127/);
  assert.match(serviceText[2], /205 MiB/);
  assert.match(serviceText[3], /5\.0 GiB/);
  const tableReachability = await serviceWrap.evaluate(wrapper => {
    const table = wrapper.querySelector('table');
    const cells = [...wrapper.querySelectorAll('tbody tr:first-child td')];
    const before = wrapper.scrollLeft;
    const max = Math.max(0, wrapper.scrollWidth - wrapper.clientWidth);
    wrapper.scrollLeft = max;
    const frame = wrapper.getBoundingClientRect();
    const last = cells.at(-1)?.getBoundingClientRect();
    wrapper.scrollLeft = before;
    return {
      overflowX: getComputedStyle(wrapper).overflowX,
      scrollable: wrapper.scrollWidth > wrapper.clientWidth + 1,
      tableWidth: table.getBoundingClientRect().width,
      lastVisibleAtEnd: !!last && last.left >= frame.left - 1 && last.right <= frame.right + 1
    };
  });
  assert.equal(tableReachability.overflowX, 'auto', name + ' service table scroll mode');
  if (page.viewportSize().width < 600) {
    assert.ok(tableReachability.scrollable, name + ' narrow service table lost columns');
    assert.ok(tableReachability.lastVisibleAtEnd, name + ' narrow service table last column unreachable');
  } else {
    assert.ok(!tableReachability.scrollable, name + ' wide service table unexpectedly scrolls');
  }
  for (const [kind, count] of [['wired', 3], ['unknown', 0], ['wireless', 5]]) {
    await filter(kind).click();
    assert.equal(await current(), kind, name + ' active filter');
    assert.equal(await rows.count(), count, name + ' ' + kind + ' count');
    assert.ok(await rows.evaluateAll((items, expected) => items.every(el =>
      el.getAttribute('data-fl-kind') === expected), kind), name + ' mixed connection types');
    assert.equal(await list.locator('[data-fl-no-device]').isVisible(), count === 0, name + ' empty message');
  }

  await search.fill('客厅');
  assert.deepEqual(await titles(), ['客厅手机', '客厅电视'], name + ' alias search');
  for (const query of ['192.0.2.11', '02:00:00:00:00:01', '小米', '客厅   mI-12']) {
    await search.fill(query);
    assert.deepEqual(await titles(), ['客厅手机'], name + ' search ' + query);
  }
  const selection = () => search.evaluate(el => [el.value, el === document.activeElement,
    el.selectionStart, el.selectionEnd]);
  await search.evaluate(el => el.setSelectionRange(1, 4));
  const before = await selection();
  assert.equal(before[1], true, name + ' search did not receive focus');
  await page.locator('.fl-root').evaluate(el => el._flowloom.refresh());
  assert.deepEqual(await selection(), before, name + ' refresh lost search text, focus or selection');
  assert.equal(await current(), 'wireless', name + ' refresh lost filter');
  assert.deepEqual(await titles(), ['客厅手机'], name + ' refresh lost results');
  await filter('wired').click();
  assert.equal(await rows.count(), 0, name + ' search must also respect link type');
  await filter('all').click();
  assert.deepEqual(await titles(), ['客厅手机'], name + ' restoring filter reset query');
  await checkDeviceDetails(page, name);
  assert.equal(await search.inputValue(), before[0], name + ' closing details reset search');
  await search.fill('');
  assert.equal(await rows.count(), 8, name + ' clearing search did not restore all devices');
}

async function check(browser, viewport, colorScheme, native) {
  const name = [native ? 'native' : 'demo', viewport.width, colorScheme].join('-');
  const page = await browser.newPage({ viewport, colorScheme, offline: true });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('request', req => { if (/^https?:/.test(req.url())) errors.push('External request'); });
  await page.goto(demo);
  await page.evaluate(mount, native);
  let baseline;
  for (const state of ['loading', 'live', 'single', 'long', 'empty', 'offline', 'count', 'failure', 'recovered']) {
    const stage = name + '-' + state;
    const data = await page.evaluate(measure, state);
    if (screenshots) await page.screenshot({ path: path.join(screenshots, stage + '.png'), fullPage: true });
    assert.deepEqual(errors, [], stage);
    assert.deepEqual(data.overflow, [], stage + ' horizontal overflow');
    assert.equal(data.metrics, 4, stage + ' metrics');
    assert.ok(data.cards.length >= 10, stage + ' missing dashboard panels');
    assert.equal(data.skeleton, state === 'loading', stage + ' skeleton');
    if (['live', 'single', 'long', 'recovered'].includes(state)) {
      assert.ok(data.donut, stage + ' missing donut');
      assert.ok(data.icons.length, stage + ' missing app icons');
      for (const { width, height } of data.icons)
        assert.ok(width > 0 && width === height, stage + ' icon dimensions');
    }
    if (!baseline) baseline = data.cards;
    assert.equal(data.cards.length, baseline.length, stage + ' card count');
    data.cards.forEach((card, i) => {
      assert.ok(card.width > 0 && card.height > 0, stage + ' invisible card ' + i);
      for (const [key, value] of Object.entries(card)) {
        const initial = baseline[i][key];
        assert.ok(Math.abs(value - initial) < 0.5,
          stage + ' card ' + i + ' ' + key + ' changed from ' + initial + ' to ' + value);
      }
    });
  }
  await checkDeviceDetails(page, name);
  assert.deepEqual(errors, [], name + ' device details');
  await page.setViewportSize(viewport);
  await checkServices(page, name + '-services', native);
  assert.deepEqual(errors, [], name + ' services');
  await page.close();
  console.log(name, baseline.length, 'stable cards across 9 states, device filters, search and details');
}

async function main() {
  if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 960 }])
      for (const theme of ['light', 'dark'])
        for (const native of [true, false]) await check(browser, viewport, theme, native);
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; });
