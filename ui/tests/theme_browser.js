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
    '.fl-main, .fl-section-head, .fl-header-actions, .fl-chart-legend, .fl-actions, .fl-rule-row, .fl-budget, .fl-observers label'
  )].filter(node => node.scrollWidth > node.clientWidth + 1).map(x => [x.className, x.clientWidth, x.scrollWidth]);
  const targets = [...shell.querySelectorAll('button, a, select, .fl-switch, summary, [type="search"]')].filter(node =>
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

async function palette(page, expected) {
  const color = expected ? 'dark' : 'light';
  await page.waitForFunction(scheme => getComputedStyle(document.querySelector('.fl-shell')).colorScheme === scheme,
    color, { timeout: 2500 });
  assert.equal(await page.locator('[data-fl-action^="theme-"]').count(), 0);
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

async function wanBreakpoints(page, scheme, widths) {
  const ports = page.locator('[data-fl-wan-ports]');
  const prefix = (cssDir ? 'aurora-' : 'native-') + 'wan-' + scheme + '-';
  for (const width of widths) {
    await page.setViewportSize({ width, height: 920 });
    for (const all of [false, true]) {
      await page.locator('.fl-root').evaluate((root, all) => {
        const app = root._flowloom;
        app.wan = { ...app.wan, degraded: true, partial: true, running: !all, gaps: all ? 17 : 0 };
        app.wanOpen = false;
        app.render();
      }, all);
      const name = prefix + width + (all ? '-all' : '-partial');
      const toggle = ports.locator('[data-fl-wan-toggle]');
      const note = ports.locator('.fl-wan-heading .fl-wan-note');
      assert.equal(await note.innerText(), all ? '采样已停止 · 非完整日 · 中断 17 次 · 计量降级' : '非完整日 · 计量降级');
      if (screenshots && !all) await ports.screenshot({ path: path.join(screenshots, name + '-closed.png') });
      await toggle.click();
      const checks = await ports.evaluate(node => {
        const left = el => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return range.getClientRects()[0].left;
        };
        const header = [...node.querySelectorAll('.fl-wan-heading b, .fl-wan-number b')].map(left);
        const lines = [...node.querySelectorAll('.fl-wan-rows > div')];
        const warning = node.querySelector('.fl-wan-note');
        const text = [...node.querySelectorAll('.fl-wan-note, .fl-wan-number b, .fl-wan-period, .fl-wan-rows > div > span')];
        return {
          maxOffset: Math.max(...lines.flatMap(row => [...row.querySelectorAll('b, strong')].map((el, i) =>
            Math.abs(left(el) - header[i]))), Math.abs(left(node.querySelector('p')) - header[0])),
          clipped: text.filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
            .map(el => el.textContent),
          warningHeight: warning.getBoundingClientRect().height,
          height: node.querySelector('button').getBoundingClientRect().height
        };
      });
      assert.ok(checks.maxOffset < 2 && checks.warningHeight <= 38 && checks.height <= (width <= 640 ? 160 : 110),
        name + ' ' + JSON.stringify(checks));
      assert.deepEqual(checks.clipped, [], name);
      if (screenshots) await ports.screenshot({ path: path.join(screenshots, name + '-open.png') });
    }
  }
}

async function test(browser, width, scheme) {
  const dark = scheme === 'dark', frame = width + '-' + scheme;
  const page = await browser.newPage({ viewport: { width, height: 920 }, colorScheme: scheme,
    deviceScaleFactor: width === 2560 ? 1.5 : 1, offline: true });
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
  await palette(page, dark);
  await check(page, 'demo-' + frame);
  await screenshot(page, 'demo-' + frame);
  await page.emulateMedia({ colorScheme: dark ? 'light' : 'dark' });
  await palette(page, !dark);
  await page.emulateMedia({ colorScheme: scheme });
  await hostTheme(page, !dark);
  await palette(page, !dark);
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--surface', '#123456');
    document.documentElement.style.setProperty('--text', '#abcdef');
  });
  assert.deepEqual(await page.locator('.fl-card').first().evaluate(node => [
    getComputedStyle(node).backgroundColor, getComputedStyle(node).color
  ]), ['rgb(18, 52, 86)', 'rgb(171, 205, 239)']);
  assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-darkmode')), String(!dark));
  await page.reload();
  await palette(page, dark);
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
    await palette(page, dark);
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
    await hostTheme(page, !dark);
    await palette(page, !dark);
    assert.deepEqual(await check(page, name), cards, name + ' theme movement');
    await page.locator('.fl-root').evaluate(root => root._flowloom.refresh());
    await palette(page, !dark);
    await hostTheme(page, dark);
    await palette(page, dark);
    await page.keyboard.press('Tab');
    await page.locator('[data-fl-action=refresh]').focus();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-fl-action')), 'refresh');
    assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineWidth), '2px');
    if (tab === 'overview') {
      const ports = page.locator('[data-fl-wan-ports]');
      const toggle = ports.locator('[data-fl-wan-toggle]'), detail = ports.locator('[data-fl-wan-detail]');
      const host = await page.addStyleTag({ content: `
        .fl-wan:is(details) { margin: 8px 0 !important; box-shadow: inset 1px 1px red !important; }
        .fl-wan summary::before, .fl-wan button::before { content: '›' !important; }
        .fl-wan summary::after, .fl-wan button::after { content: '›' !important; }
      ` });
      assert.equal(await ports.locator('summary, details').count(), 0);
      assert.match(await toggle.innerText(), /09:45 – 11:49/);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      assert.equal(await detail.isVisible(), false);
      assert.equal(await toggle.getAttribute('aria-controls'), await detail.getAttribute('id'));
      const layout = await ports.evaluate(node => {
        const header = node.querySelector('button');
        const rect = el => el.getBoundingClientRect();
        const columns = node.querySelectorAll('.fl-wan-heading, .fl-wan-number b');
        const metrics = [...document.querySelectorAll('.fl-metric-label')];
        return {
          aligned: metrics.every((el, i) => Math.abs(rect(el).left - rect(columns[i]).left) < 2),
          height: rect(node).height, note: rect(node.querySelector('.fl-wan-note')).height,
          arrows: node.querySelectorAll('.fl-wan-chevron').length,
          markers: ['::before', '::after'].map(part => getComputedStyle(header, part).content)
        };
      });
      assert.equal(layout.arrows, 1);
      assert.deepEqual(layout.markers, ['none', 'none']);
      assert.ok(layout.height <= (width >= 870 ? 76 : 126) && layout.note <= 20, JSON.stringify(layout));
      if (width >= 1440) assert.equal(layout.aligned, true, JSON.stringify(layout));
      assert.deepEqual(await check(page, name + '-host'), cards, name + ' firmware overrides');
      await toggle.focus();
      await page.keyboard.press('Enter');
      assert.match(await ports.innerText(), /lan4/);
      assert.match(await ports.innerText(), /交换芯片/);
      assert.match(await ports.innerText(), /本次采样累计/);
      assert.equal(await ports.locator('.fl-wan-rows > div').first().locator('> span').count(), 4);
      const detailAligned = await ports.evaluate(node => {
        const row = node.querySelector('.fl-wan-rows > div');
        const rect = el => el.getBoundingClientRect();
        const cells = [...row.children];
        const heading = node.querySelector('.fl-wan-time');
        const numbers = [...node.querySelectorAll('.fl-wan-number')];
        return [Math.abs(rect(cells[0]).left - rect(heading).left) < 2,
          ...cells.slice(1).map((el, i) => Math.abs(rect(el).left - rect(numbers[i]).left) < 2)];
      });
      if (width >= 870)
        assert.deepEqual(detailAligned, [true, true, true, true], name + ' WAN detail columns');
      assert.deepEqual(await ports.locator('b').evaluateAll(nodes => nodes
        .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.innerText)), [], name + ' WAN labels');
      await page.locator('.fl-root').evaluate(root => root._flowloom.refresh());
      assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.equal(await detail.isVisible(), true);
      if (screenshots) await ports.screenshot({ path: path.join(screenshots, name + '-wan.png') });
      await check(page, name + '-ports');
      await page.keyboard.press('Enter');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      assert.equal(await detail.isVisible(), false);
      await host.evaluate(node => node.remove());
      assert.deepEqual(await check(page, name + '-collapsed'), cards, name + ' WAN collapse');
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
      if (width === 1440) await wanBreakpoints(page, scheme, [320, 640, 641, 870, 871, 960, 1100, 1440]);
      if (width === 2560) await wanBreakpoints(page, scheme, [2560]);
    } else if (tab === 'rules') {
      const protocols = page.locator('[data-fl-protocols]');
      assert.equal(await protocols.locator('.fl-gap-row').count(), 9);
      assert.match(await protocols.innerText(), /Tailscale 发现/);
      await protocols.focus();
      const scroll = await protocols.evaluate(el => {
        if (el.scrollWidth > el.clientWidth + 1 ||
            el.getBoundingClientRect().bottom > el.nextElementSibling.getBoundingClientRect().top) return -1;
        el.scrollTop = 300;
        return el.scrollTop;
      });
      assert.ok(scroll >= 0 && (width > 400 || scroll > 0), name + ' protocol panel fits');
      await page.locator('.fl-root').evaluate(root => root._flowloom.refresh());
      assert.deepEqual(await protocols.evaluate(el => [el.scrollTop, el === document.activeElement]), [scroll, true]);
      assert.deepEqual(await check(page, name + '-protocols'), cards, name + ' protocol refresh movement');
      const rule = action => page.locator('[data-fl-action=rule-' + action + ']');
      assert.ok(await rule('apply').isDisabled());
      assert.match(await page.locator('.fl-dns').innerText(), /窗口内未见应答/);
      await rule('check').focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('[data-fl-action=rule-apply]').disabled);
      assert.ok(await page.locator('[data-fl-update-status]').evaluate(node => node === document.activeElement));
      assert.deepEqual(await check(page, name + '-available'), cards, name + ' update available movement');
      await rule('apply').click();
      await page.waitForFunction(() => document.querySelector('.fl-rule-metrics strong').textContent === 'v3');
      assert.deepEqual(await check(page, name + '-updated'), cards, name + ' update movement');
      page.once('dialog', dialog => dialog.accept());
      await rule('restore').click();
      await page.waitForFunction(() => document.querySelector('.fl-rule-metrics strong').textContent === 'v2');
      const group = kind => page.locator('[data-fl-reason-group=' + kind + ']');
      assert.equal(await group('primary').getAttribute('aria-pressed'), 'true');
      assert.match(await page.locator('[data-fl-gaps]').innerText(), /无匹配规则/);
      await group('detail').focus();
      await page.keyboard.press('Enter');
      assert.equal(await group('detail').getAttribute('aria-pressed'), 'true');
      assert.match(await page.locator('[data-fl-gaps]').innerText(), /UDP 443/);
      assert.equal(await group('detail').evaluate(el => el === document.activeElement), true);
      assert.deepEqual(await check(page, name + '-details'), cards, name + ' detail movement');
      const search = page.locator('[data-fl-rule-search]');
      await search.fill('GitHub');
      assert.equal(await page.locator('.fl-rule-row').count(), 1);
      await page.locator('.fl-root').evaluate(root => root._flowloom.refresh());
      assert.equal(await search.inputValue(), 'GitHub');
      assert.equal(await search.evaluate(el => el === document.activeElement), true);
    } else {
      const picker = page.locator('.fl-observers summary');
      const choice = name => page.locator('[data-fl-observer][value="' + name + '"]');
      assert.deepEqual(await page.locator('.fl-settings-group').evaluateAll(groups =>
        groups.map(node => node.getAttribute('aria-label'))), ['观察范围', '识别方式', '资源与容量']);
      assert.equal(await page.locator('.fl-settings-page').evaluate(settings => {
        const heading = settings.querySelector('.fl-section-head > div').getBoundingClientRect();
        const button = settings.querySelector('[data-fl-action=refresh]').getBoundingClientRect();
        const fields = [...settings.querySelectorAll('.fl-setting > :last-child')];
        const right = fields[0].getBoundingClientRect().right;
        return heading.right <= button.left && heading.top < button.bottom && button.top < heading.bottom &&
          fields.every(field => Math.abs(field.getBoundingClientRect().right - right) < 1);
      }), true, 'settings control alignment');
      const nextPanel = () => page.locator('.fl-settings-group').nth(1)
        .evaluate(el => el.getBoundingClientRect().top + scrollY);
      const originalTop = await nextPanel();
      await picker.click();
      assert.equal(await nextPanel(), originalTop, 'opening the list must not move settings');
      const popup = page.locator('.fl-observers [role=group]');
      assert.ok(await popup.evaluate(el => {
        const box = el.getBoundingClientRect();
        return getComputedStyle(el).position === 'absolute' && box.left >= 0 && box.right <= innerWidth &&
          box.top >= 0 && box.bottom <= innerHeight && el.contains(document.elementFromPoint(
            box.left + box.width / 2, box.top + box.height / 2));
      }), name + ' picker overlays the other settings');
      assert.equal(await choice('lan1').isDisabled(), true);
      assert.equal(await choice('wan').isDisabled(), true);
      await choice('br-guest').check();
      assert.equal(await nextPanel(), originalTop, 'multiple interfaces must not move settings');
      assert.equal(await page.locator('[data-fl-learning]').isDisabled(), true);
      await check(page, name + '-picker');
      await screenshot(page, name + '-picker');
      await page.keyboard.press('Escape');
      assert.equal(await popup.isVisible(), false);
      assert.equal(await picker.evaluate(el => document.activeElement === el), true);
      await picker.click();
      await page.locator('.fl-settings-page h1').click();
      assert.equal(await popup.isVisible(), false);
      assert.equal(await nextPanel(), originalTop);
      await page.locator('select[data-fl-detail_rows]').selectOption('2048');
      assert.match(await page.locator('[data-fl-budget]').innerText(), /1008 KiB/);
      await captureFocus(page);
      await hostTheme(page, !dark);
      assert.equal(await choice('br-guest').isChecked(), true);
      await page.locator('[data-fl-action=refresh]').click();
      assert.equal(await choice('br-guest').isChecked(), true);
      await page.locator('[data-fl-mode]').selectOption('count');
      assert.equal(await page.locator('[data-fl-http]').isDisabled(), true);
      await page.locator('[data-fl-action=reset-settings]').click();
      assert.equal(await choice('br-guest').isChecked(), false);
      assert.equal(await choice('br-lan').isChecked(), true);
      await picker.click();
      await choice('br-guest').check();
      await picker.click();
      await page.locator('[data-fl-action=configure]').click();
      await page.waitForFunction(() => !document.querySelector('.fl-root')._flowloom.saving);
      assert.equal(await choice('br-guest').isChecked(), true);
      assert.equal(await choice('br-lan').isChecked(), true);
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
    for (const width of [390, 1440, 320, 2560])
      for (const scheme of ['light', 'dark']) await test(browser, width, scheme);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
