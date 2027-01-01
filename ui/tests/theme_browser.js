// SPDX-License-Identifier: GPL-2.0-only
// Offline Chromium test. FLOWLOOM_THEME_CSS selects optional local LuCI CSS
// fixtures. FLOWLOOM_LOGOS may point to a prepared local logo package.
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
const cssDir = process.env.FLOWLOOM_THEME_CSS;
const logos = process.env.FLOWLOOM_LOGOS;
const executablePath = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium',
  '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(x => fs.existsSync(x));

async function hostTheme(page, dark) {
  await page.evaluate(d => {
    if (d == null) document.documentElement.removeAttribute('data-darkmode');
    else document.documentElement.setAttribute('data-darkmode', String(d));
  }, dark);
}

function measure() {
  const shell = document.querySelector('.fl-shell');
  const cards = [...shell.querySelectorAll('.fl-card, .fl-metric, .fl-setting, .fl-settings-footer')];
  const overflow = [document.documentElement, shell, ...cards, ...shell.querySelectorAll(
    '.fl-main, .fl-section-head, .fl-header-actions, .fl-chart-legend, .fl-theme-control, .fl-actions, .fl-rule-row'
  )].filter(node => node.scrollWidth > node.clientWidth + 1).map(x => [x.className, x.clientWidth, x.scrollWidth]);
  const targets = [...shell.querySelectorAll('button, a, select, .fl-switch, [type="search"]')].filter(node =>
    node.offsetWidth > 0 && (node.offsetWidth < 44 || node.offsetHeight < 44)).map(x => [x.className, x.offsetWidth, x.offsetHeight]);
  return { overflow, targets, cards: cards.map(node => [node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight]) };
}

async function mount(page, tab) {
  await page.evaluate(({ tab, logos }) => {
    const old = document.querySelector('.fl-root');
    const api = old._flowloom.api;
    old._flowloom.destroy();
    const root = document.createElement('div');
    if (!document.querySelector('#view')) {
      const main = document.createElement('div');
      main.id = 'maincontent';
      main.innerHTML = '<div class="container"><div id="view"></div></div>';
      old.replaceWith(main);
      main.querySelector('#view').appendChild(root);
    } else old.replaceWith(root);
    const options = { page: tab, url: target => '#' + target, iconOptions: { resource: key => key } };
    document.body.setAttribute('data-page', 'admin-flowloom-' + tab);
    const catalog = window.offlineCatalog || (window.offlineCatalog = api.catalog.bind(api));
    const app = window.FlowLoomUI.mount(root, { ...api, async catalog() {
      return { ...await catalog(), official_icons: logos };
    } }, options)._flowloom;
    window.pendingLayout = [...root.querySelectorAll('.fl-card, .fl-metric, .fl-setting, .fl-settings-footer')]
      .map(x => [x.offsetLeft, x.offsetTop, x.offsetWidth, x.offsetHeight]);
  }, { tab, logos: !!logos });
  await page.waitForFunction(() => !document.querySelector('.fl-root')._flowloom.state.loading);
  await page.evaluate(() => document.fonts.ready);
}

async function palette(page, expected, mode) {
  const color = expected ? 'dark' : 'light';
  await page.waitForFunction(scheme => getComputedStyle(document.querySelector('.fl-shell')).colorScheme === scheme,
    color, { timeout: 2500 });
  const selected = page.locator('.fl-theme-choice[aria-pressed=true]');
  assert.equal(await selected.count(), 1);
  assert.equal(await selected.getAttribute('data-fl-action'), 'theme-' + mode);
}

async function check(page, name) {
  const result = await page.evaluate(measure);
  assert.deepEqual(result.overflow, [], name + ' horizontal overflow');
  assert.deepEqual(result.targets, [], name + ' control size');
  return result.cards;
}

async function screenshot(page, name) {
  if (!screenshots) return;
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await Promise.all([...document.querySelectorAll('img')].map(async node => {
      node.loading = 'eager';
      await node.decode().catch(() => {});
    }));
  });
  await page.screenshot({ path: path.join(screenshots, name + '.png'), fullPage: true });
}

async function captureFocus(page) {
  const checks = await page.locator('.fl-root').evaluate(async root => {
    const app = root._flowloom, original = app.api.status;
    const live = await original(), button = name => root.querySelector('[data-fl-action=capture-' + name + ']');
    const retained = [];
    for (const name of ['start', 'stop']) {
      button(name).focus();
      await app.pollCapture();
      retained.push(document.activeElement === button(name));
    }
    app.api.status = () => ({ ...live, detail_left: 0 });
    await app.pollCapture();
    button('start').focus();
    await app.pollCapture();
    retained.push(document.activeElement === button('start'));
    app.api.status = original;
    await app.pollCapture();
    const changed = document.activeElement !== button('start');
    const outside = document.body.appendChild(document.createElement('button'));
    button('stop').focus();
    const poll = app.pollCapture();
    outside.focus();
    await poll;
    const left = document.activeElement === outside;
    outside.remove();
    return { retained, changed, left };
  });
  assert.deepEqual(checks, { retained: [true, true, true], changed: true, left: true });
}

async function test(browser, width, scheme) {
  const dark = scheme === 'dark', frame = width + '-' + scheme;
  const page = await browser.newPage({ viewport: { width, height: 920 }, colorScheme: scheme, offline: true });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', req => { if (/^https?:/.test(req.url())) errors.push('External request'); });
  if (logos) await page.route('**/flowloom/logos/*', route => {
    const filename = path.basename(new URL(route.request().url()).pathname);
    if (!/^[\w.-]+\.(png|jpg|webp|ico|svg|jpeg)$/.test(filename)) return route.abort();
    return route.fulfill({ path: path.join(logos, filename) });
  });
  await page.goto(demo);
  await palette(page, dark, 'system');
  await check(page, 'demo-' + frame);
  await screenshot(page, 'demo-' + frame);
  const choose = token => page.locator('[data-fl-action=theme-' + token + ']').click();
  await page.emulateMedia({ colorScheme: dark ? 'light' : 'dark' });
  await palette(page, !dark, 'system');
  await page.emulateMedia({ colorScheme: scheme });
  await hostTheme(page, !dark);
  await palette(page, !dark, 'system');
  await choose(scheme);
  await palette(page, dark, scheme);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-darkmode')), String(!dark));
  await page.reload();
  await palette(page, dark, scheme);
  await choose('system');
  await hostTheme(page, dark);
  if (cssDir) {
    // As in the LuCI loader: firmware CSS first, app stylesheet last.
    for (const name of ['cascade.css', 'mwrt-aurora-full.css', 'mwrt-aurora-chrome.css']) {
      const source = fs.readFileSync(path.join(cssDir, name), 'utf8');
      await page.evaluate(text => {
        const style = document.createElement('style');
        style.textContent = text;
        document.head.insertBefore(style, document.querySelector('link[rel=stylesheet]'));
      }, source);
    }
  }
  for (const tab of ['overview', 'rules', 'capture']) {
    const name = (cssDir ? 'aurora-' : 'native-') + tab + '-' + frame;
    await mount(page, tab);
    await palette(page, dark, 'system');
    assert.equal(await page.locator('.fl-shell h1').first().evaluate(el => {
      const shell = el.closest('.fl-shell');
      const probe = document.createElement('span');
      probe.style.color = 'var(--fl-ink)';
      shell.appendChild(probe);
      const expected = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(el).color, expected];
    }).then(pair => pair[0] === pair[1]), true);
    const cards = await check(page, name);
    assert.deepEqual(cards, await page.evaluate(() => window.pendingLayout), name + ' skeleton');
    await screenshot(page, name);
    const inverse = dark ? 'light' : 'dark';
    await choose(inverse);
    await palette(page, !dark, inverse);
    assert.deepEqual(await check(page, name), cards, name + ' theme movement');
    await page.locator('.fl-root').evaluate(root => root._flowloom.refresh());
    await palette(page, !dark, inverse);
    await choose('system');
    await hostTheme(page, !dark);
    await palette(page, !dark, 'system');
    await hostTheme(page, dark);
    await palette(page, dark, 'system');
    await page.locator('[data-fl-action=theme-system]').focus();
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-fl-action')), 'theme-light');
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineWidth), '2px');
    if (tab === 'overview') {
      const plot = page.locator('[data-fl-chart]');
      const length = Number(await plot.getAttribute('aria-valuemax'));
      await plot.focus();
      await page.keyboard.press('Home');
      assert.equal(await plot.getAttribute('aria-valuenow'), '0');
      await page.keyboard.press('ArrowRight');
      assert.equal(await plot.getAttribute('aria-valuenow'), '1');
      await page.keyboard.press('Escape');
      assert.equal(await plot.getAttribute('aria-valuenow'), String(length));
      await plot.hover({ position: { x: 1, y: 8 } });
      assert.equal(await plot.getAttribute('aria-valuenow'), '0');
      const plotHeight = await page.locator('.fl-chart-line.download').evaluate(node => node.getBoundingClientRect().height);
      assert.ok(plotHeight > 85, name + ' chart not using the available height');
    } else if (tab === 'rules') {
      const search = page.locator('[data-fl-rule-search]');
      await search.fill('GitHub');
      assert.equal(await page.locator('.fl-rule-row').count(), 1);
      await page.locator('.fl-root').evaluate(root => root._flowloom.refresh());
      assert.equal(await search.inputValue(), 'GitHub');
      assert.equal(await search.evaluate(el => el === document.activeElement), true);
    } else {
      const picker = page.locator('select[data-fl-interface]');
      await picker.selectOption('lan1');
      await captureFocus(page);
      await choose(inverse);
      assert.equal(await picker.inputValue(), 'lan1');
      await page.locator('[data-fl-action=refresh]').click();
      assert.equal(await picker.inputValue(), 'lan1');
      await page.locator('[data-fl-mode]').selectOption('count');
      assert.equal(await page.locator('[data-fl-http]').isDisabled(), true);
      await page.locator('[data-fl-action=reset-settings]').click();
      assert.equal(await picker.inputValue(), 'br-lan');
      await picker.selectOption('wlan1');
      await page.locator('[data-fl-action=configure]').click();
      await page.waitForFunction(() => !document.querySelector('.fl-root')._flowloom.saving);
      assert.equal(await picker.inputValue(), 'wlan1');
      await page.locator('[data-fl-notice-close]').click();
      assert.equal(await page.locator('[data-fl-notice]').isVisible(), false);
    }
  }
  assert.deepEqual(errors, [], frame);
  await page.close();
  console.log(frame, 'appearance, keyboard, stable panels, chart, filters and interface editor passed');
}

(async () => {
  if (screenshots) fs.mkdirSync(screenshots, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    for (const width of [390, 1440, 320])
      for (const scheme of ['light', 'dark']) await test(browser, width, scheme);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
