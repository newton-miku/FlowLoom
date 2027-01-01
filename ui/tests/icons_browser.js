// SPDX-License-Identifier: GPL-2.0-only
// Optional local regression. The browser requests are fulfilled from disk.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require(require.resolve('playwright-core', {
  paths: [__dirname, path.resolve(__dirname, '../build')]
}));
const { apps, devices } = require('../../tools/icon_sources.json');
const ui = path.resolve(__dirname, '..');
const pack = path.resolve(process.env.FLOWLOOM_LOGOS || path.resolve(ui, '../.local/logos'));
const executablePath = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(p => fs.existsSync(p));
const origin = 'http:' + '//flowloom.invalid';
const base = '/htdocs/luci-static/resources/flowloom/';
const names = new Set([...apps, ...devices].map(x => x.file));

async function main() {
  assert.ok(fs.existsSync(path.join(pack, '.installed')), 'Build the local pack before running this test');
  const browser = await chromium.launch({ executablePath });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1560 }, serviceWorkers: 'block' });
    const unexpected = [], failures = [], seen = new Set(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        const p = url.pathname;
        if (p === '/') return route.fulfill({ path: path.join(ui, 'index.html') });
        if (p === '/favicon.ico') return route.fulfill({ status: 204 });
        if (p === '/legacy/flowloom/logos/1013.png') return route.fulfill({ status: 404 });
        if (p === '/legacy/flowloom/logos/1013.jpg') {
          // Only the old extension is present on a previous installation.
          return route.fulfill({ path: path.join(pack, '1013.png'), contentType: 'image/png' });
        }
        if (p.startsWith(base)) {
          const file = p.slice(base.length);
          if (/^(style\.css|(?:model|identity|icons|render)\.js)$/.test(file))
            return route.fulfill({ path: path.join(ui, p) });
          if (file.startsWith('logos/') && names.has(file.slice(6))) {
            seen.add(file.slice(6));
            return route.fulfill({ path: path.join(pack, file.slice(6)) });
          }
          if (file === 'icons/absent.png') {
            failures.push(file);
            return route.fulfill({ status: 404 });
          }
        }
      }
      unexpected.push(url.href);
      return route.abort();
    });
    await page.goto(origin);
    await page.waitForSelector('.fl-app-rank');
    await page.evaluate(async () => {
      const root = document.getElementById('app');
      const app = root._flowloom;
      app.opts.iconOptions = { resource: p => '/htdocs/luci-static/resources/' + p };
      app.state.catalog.official_icons = true;
      app.render();
      await Promise.all([...root.querySelectorAll('img')].map(i => { i.loading = 'eager'; return i.decode(); }));
    });
    assert.ok(await page.locator('.fl-app-rank img').count() > 0);
    assert.ok(await page.locator('.fl-device-rank img').count() > 0);
    await page.evaluate(async apps => {
      const root = document.getElementById('app'), app = root._flowloom;
      clearInterval(app.timer);
      const rows = [1013, 1102, 1001, 2001, 2002].map((id, i) => ({
        ...apps.find(x => x.id === id), category: '示例应用', value: 1048576 * (5 - i),
        up: 1024, down: 1048576 * (5 - i) - 1024, flows: 5 - i
      }));
      app.state.detailContext = { type: 'service', id: rows[0].id, item: rows[0] };
      if (!app.services().includes('fl-table-primary')) throw new Error('Missing service table');
      document.documentElement.setAttribute('data-darkmode', 'true');
      root.innerHTML = '<div class="fl-shell"><div class="fl-main" style="max-width: 520px">' +
        app.ranking('应用流量排行', rows, false) + app.ruleCatalogRows(rows) + app.accessDialog() + '</div></div>';
      await Promise.all([...root.querySelectorAll('img')].map(i => { i.loading = 'eager'; return i.decode(); }));
    }, apps.map(({id, name}) => ({id, name})));
    for (const [selector, count] of [['.fl-app-rank', 5], ['.fl-rule-icon', 5], ['.fl-access-dialog', 1]]) {
      await page.waitForFunction(({ selector, count }) => document.querySelectorAll(selector +
        ' img[data-fl-loaded]').length === count, { selector, count }, { timeout: 3000 });
    }
    if (process.env.FLOWLOOM_SCREENSHOTS) {
      fs.mkdirSync(process.env.FLOWLOOM_SCREENSHOTS, { recursive: true });
      await page.locator('.fl-rank-card').screenshot({ path: path.join(process.env.FLOWLOOM_SCREENSHOTS, 'icons-rank-dark.png') });
    }
    await page.evaluate(async ({ apps, devices }) => {
      const root = document.getElementById('app'), app = root._flowloom;
      const options = { ...app.opts.iconOptions };
      const checkImage = html => {
        const el = document.createElement('div');
        el.innerHTML = html;
        if (!el.querySelector('.fl-device-icon img')) throw new Error('Missing device image');
      };
      const phone = { hostname: 'Mi-12', brand: '小米', name: 'Mi-12', ip: '192.0.2.3' };
      checkImage(app.deviceList([phone]));
      checkImage(app.deviceDetail(phone));
      if (!app.ruleCatalogRows(apps).includes('logos/2001.ico')) throw new Error('Missing DNSPod rule icon');
      clearInterval(app.timer);
      root.className = 'fl-root';
      root.innerHTML = '<div class="fl-shell" style="display:grid;grid-template-columns:repeat(10,1fr);gap:6px;padding:12px"></div>';
      const shell = root.firstElementChild;
      const icons = window.FlowLoomIcons;
      const tile = (name, html) => '<div style="text-align:center;background:var(--fl-card);border-radius:8px;padding:6px;font-size:12px">' +
        html + '<div>' + name + '</div></div>';
      shell.innerHTML = apps.map(x => tile(x.name, icons.app(x, options))).join('') +
        devices.map(x => tile(x.name, '<span class="fl-device-icon"><svg></svg>' +
          icons.device(x.name, options) + '</span>')).join('');
      await Promise.all([...document.images].map(i => { i.loading = 'eager'; return i.decode(); }));
    }, { apps: apps.map(({id, name}) => ({id, name})), devices: devices.map(({name}) => ({name})) });
    assert.equal(await page.locator('img').count(), apps.length + devices.length);
    assert.deepEqual([...seen].sort(), [...names].sort());
    for (const [width, mode] of [[1200, 'dark'], [390, 'light']]) {
      await page.setViewportSize({ width, height: 1560 });
      await page.evaluate(mode => {
        const shell = document.querySelector('.fl-shell');
        document.documentElement.setAttribute('data-darkmode', String(mode === 'dark'));
        if (getComputedStyle(shell).colorScheme !== mode) throw Error('LuCI theme inheritance failed');
        shell.style.gridTemplateColumns = 'repeat(' + (innerWidth > 600 ? 10 : 4) + ',1fr)';
      }, mode);
      const bad = await page.locator('img').evaluateAll(images => images.filter(img => {
        const box = img.getBoundingClientRect(), slot = img.parentElement.getBoundingClientRect();
        const app = img.closest('.fl-app-icon');
        const darkSymbol = /logos\/(1001\.ico|1019\.ico|1079\.ico|1141\.ico|1152\.ico|1180\.ico|2002\.png)$/.test(img.src);
        const edge = darkSymbol && document.documentElement.getAttribute('data-darkmode') === 'true';
        return !img.naturalWidth || !img.naturalHeight || box.width !== slot.width || box.height !== slot.height ||
          Math.abs(box.x - slot.x) > 0.5 || Math.abs(box.y - slot.y) > 0.5 ||
          getComputedStyle(img).backgroundColor !== (!app ? 'rgb(255, 255, 255)' :
            img.src.endsWith('logos/1124.ico') ? 'rgb(58, 118, 240)' : 'rgba(0, 0, 0, 0)') ||
          (app && (getComputedStyle(img).opacity !== '1' || (getComputedStyle(img).filter !== 'none') !== edge ||
            getComputedStyle(app.querySelector('svg')).visibility !== 'hidden' || getComputedStyle(img).mixBlendMode !== 'normal'));
      }).map(img => img.getAttribute('src')));
      assert.deepEqual(bad, []);
      if (process.env.FLOWLOOM_SCREENSHOTS) {
        fs.mkdirSync(process.env.FLOWLOOM_SCREENSHOTS, { recursive: true });
        await page.screenshot({path: path.join(process.env.FLOWLOOM_SCREENSHOTS, 'icons-' + mode + '.png'), fullPage: true});
      }
    }
    await page.evaluate(() => {
      const shell = document.querySelector('.fl-shell'), icons = window.FlowLoomIcons;
      const opts = { resource: p => '/htdocs/luci-static/resources/' + p, official: true, files: {1001: 'absent.png'} };
      // Reuse the production error boundary on the render root.
      icons.bind(document.getElementById('app'));
      shell.innerHTML = icons.app({ id: 1001 }, opts);
      window.retryIcon = () => { shell.innerHTML = icons.app({ id: 1001 }, opts); };
    });
    await page.waitForFunction(() => document.images[0].naturalWidth > 0 && document.images[0].src.endsWith('1001.ico'));
    await page.evaluate(() => window.retryIcon());
    await page.waitForFunction(() => document.images[0].naturalWidth > 0 && document.images[0].src.endsWith('1001.ico'));
    assert.deepEqual(failures, ['icons/absent.png']);
    await page.evaluate(() => {
      document.querySelector('.fl-shell').innerHTML = window.FlowLoomIcons.app({ id: 1013 },
        { official: true, resource: p => '/legacy/' + p });
    });
    await page.waitForFunction(() => document.images[0].naturalWidth > 0 && document.images[0].src.endsWith('1013.jpg') &&
      document.images[0].hasAttribute('data-fl-loaded') && getComputedStyle(document.querySelector('.fl-app-icon svg')).visibility === 'hidden');
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log(seen.size + ' distinct local originals decoded, both themes, no external requests, error fallback passed');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
