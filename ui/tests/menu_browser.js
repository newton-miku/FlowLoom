// SPDX-License-Identifier: GPL-2.0-only
// Optional offline regression for a local Aurora theme and LuCI UI fixture.
// The browser runs native getChildren(), renderMainMenu() and mwIcon() on
// synthetic menu data. No RPC, router session or remote assets are used.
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
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium',
  '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].find(x => fs.existsSync(x));
const pages = require('../root/usr/share/luci/menu.d/luci-app-flowloom.json');
const policy = require('../../openwrt/root/usr/share/luci/menu.d/flowloom-policy.json');
const keys = ['overview', 'network', 'diagnostics', 'rules', 'admin', 'routes'];

function fixtures() {
  const dir = process.env.FLOWLOOM_THEME_CSS;
  const ui = fs.readFileSync(process.env.FLOWLOOM_LUCI_UI, 'utf8');
  const start = ui.indexOf('const UIMenu ='), end = ui.indexOf('const UITable =', start);
  assert.ok(start >= 0 && end > start, 'Unsupported LuCI menu implementation');
  const font = path.join(dir, 'argon.woff');
  const css = ['cascade.css', 'mwrt-aurora-full.css', 'mwrt-aurora-chrome.css'].map(file =>
    fs.readFileSync(path.join(dir, file), 'utf8'));
  if (fs.existsSync(font)) css.push('@font-face {font-family:argon;src:url("data:font/woff;base64,' +
    fs.readFileSync(font).toString('base64') + '") format("woff");font-weight:normal;font-style:normal}');
  return {
    ui: ui.slice(start, end), theme: fs.readFileSync(process.env.FLOWLOOM_THEME_MENU, 'utf8'), css
  };
}

async function mount({ fixture, pages, policy, keys, dark }) {
  const previous = document.getElementById('app')._flowloom;
  const api = previous.api;
  previous.destroy();
  document.documentElement.setAttribute('data-darkmode', String(dark));
  const style = document.createElement('style');
  style.textContent = fixture.css.join('\n');
  const appCSS = document.querySelector('link[rel=stylesheet]');
  document.head.insertBefore(style, appCSS);
  appCSS.disabled = true;
  document.body.innerHTML = '<div class="main"><div class="main-left" id="mainmenu"></div>' +
    '<div class="main-right"><header><div class="fill"><div class="container"><div class="flex1">' +
    '<a class="showSide"></a></div></div></div></header><div id="maincontent"><div class="container">' +
    '<div id="view"></div></div></div></div></div><div class="darkMask"></div>';
  function E(tag, attrs, children) {
    if (Array.isArray(tag)) return document.createDocumentFragment();
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (typeof value === 'function') element.addEventListener(key, value);
      else if (value != null) element.setAttribute(key, value);
    }
    element.append(...(children || []));
    return element;
  }
  const L = { env: {}, isObject: value => !!value && typeof value === 'object',
    naturalCompare: (a, b) => a.localeCompare(b), url: (...parts) => '/cgi-bin/luci/' + parts.join('/') };
  const baseclass = { singleton: value => value, extend: value => value };
  const menu = Function('baseclass', 'L', fixture.ui + '\n return UIMenu;')(baseclass, L);
  const ui = { menu, createHandlerFn: (obj, name) => obj[name].bind(obj) };
  const theme = Function('baseclass', 'ui', 'L', 'E', '_', fixture.theme)(baseclass, ui, L, E, x => x);
  const entries = { admin: { title: '管理' }, 'admin/status': { title: '状态', order: 10 },
    'admin/status/overview': { title: '设备总览' }, 'admin/network': { title: '网络', order: 40 },
    'admin/network/diagnostics': { title: '网络诊断' }, ...pages };
  function render(active, withPolicy) {
    const tree = menu.menu = { children: {} };
    for (const [url, node] of Object.entries(withPolicy ? { ...entries, ...policy } : entries)) {
      let cursor = tree;
      for (const part of url.split('/')) cursor = cursor.children[part] ||= { children: {} };
      Object.assign(cursor, node, { satisfied: true });
    }
    const target = entries[active]?.action?.type === 'alias' ? entries[active].action.path : active;
    L.env.dispatchpath = target.split('/');
    L.env.requestpath = active.split('/');
    document.getElementById('mainmenu').replaceChildren();
    theme.renderMenus(tree);
    const group = document.querySelector('[href$="/admin/flowloom"]').nextElementSibling;
    const links = [...group.querySelectorAll('a')];
    const icons = links.map(a => a.querySelector('.mw-mi').innerHTML);
    const normalized = key => {
      const probe = links[0].querySelector('.mw-mi').cloneNode(false);
      probe.innerHTML = theme._mi.I[key];
      return probe.innerHTML;
    };
    if (icons.some(html => !html || html === normalized('dot'))) throw Error('Generic or missing icon');
    const expected = ['grid', 'switch', 'search', 'list', 'key', 'route'];
    if (!icons.every((html, i) => html === normalized(expected[i]))) throw Error('Unexpected icon mapping');
    const siblings = ['status/overview', 'network/diagnostics'].map(key =>
      document.querySelector('[href$="/admin/' + key + '"] svg').innerHTML);
    if (siblings[0] !== icons[0] || siblings[1] !== icons[2]) throw Error('Unrelated menu changed');
    if (target.includes('/flowloom/') && !group.querySelector('a.active[href$="/' + target + '"]'))
      throw Error('Wrong highlight after visiting ' + active);
    return links.map(a => a.getAttribute('href').split('/').pop());
  }
  const before = render('admin/status/overview', false);
  const after = render('admin/status/overview', true);
  for (const key of keys) render('admin/flowloom/' + key, true);
  for (const [url, node] of Object.entries(pages)) if (node.action.type === 'alias') render(url, false);
  render('admin/flowloom/admin', false);
  if (innerWidth < 900) theme.handleSidebarToggle();
  appCSS.disabled = false;
  document.body.setAttribute('data-page', 'admin-flowloom-admin');
  const root = document.createElement('div');
  document.getElementById('view').appendChild(root);
  window.FlowLoomUI.mount(root, api, { page: 'capture', url: x => '#' + x });
  return { before, after };
}

(async () => {
  const fixture = fixtures();
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    for (const width of [1440, 390]) for (const scheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: {width, height: 920}, colorScheme: scheme,
        reducedMotion: 'reduce', offline: true, serviceWorkers: 'block' });
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.route(/^https?:/, route => { errors.push('Unexpected network request'); return route.abort(); });
      await page.goto(demo);
      const { before, after } = await page.evaluate(mount, { fixture, pages, policy, keys, dark: scheme === 'dark' });
      assert.deepEqual(before, keys.slice(0, 5));
      assert.deepEqual(after, keys);
      await page.waitForFunction(() => !document.querySelector('.fl-root')._flowloom.state.loading);
      await page.evaluate(() => document.fonts.ready);
      const links = page.locator('#mainmenu .slide-menu.active a');
      assert.equal(await links.count(), 5);
      await links.first().waitFor({ state: 'visible', timeout: 3000 });
      if (screenshots) {
        fs.mkdirSync(screenshots, { recursive: true });
        await page.screenshot({path: path.join(screenshots, 'menu-' + width + '-' + scheme + '.png'), animations: 'disabled'});
      }
      assert.equal(await links.evaluateAll(nodes => nodes.every(a => {
        const rect = a.querySelector('svg').getBoundingClientRect();
        return rect.width > 0 && rect.x >= 0 && rect.right <= innerWidth && a.scrollWidth <= a.clientWidth + 1;
      })), true);
      assert.deepEqual(errors, []);
      console.log(width, scheme, 'Aurora menu with five or six distinct icons, aliases and page highlights passed');
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
