// SPDX-License-Identifier: GPL-2.0-only
// Test the actual renderer without requiring a browser, network or RPC server.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const model = require('../htdocs/luci-static/resources/flowloom/model.js');
const resources = path.join(__dirname, '../htdocs/luci-static/resources/flowloom');
const source = fs.readFileSync(path.join(resources, 'render.js'), 'utf8');
const css = fs.readFileSync(path.join(resources, 'style.css'), 'utf8');

function harness(page = 'overview') {
  const root = {
    classList: { add() {} }, addEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; },
    set innerHTML(html) { this.html = html; }
  };
  const context = vm.createContext({
    FlowLoomModel: model,
    localStorage: {
      getItem() { assert.fail('No per-app theme preference'); },
      setItem() { assert.fail('No per-app theme preference'); }
    },
    document: {}, setInterval() { return 1; }, clearInterval() {}
  });
  context.window = context;
  vm.runInContext(source, context, { filename: 'render.js' });
  const app = context.FlowLoomUI.mount(root, { status: () => new Promise(() => {}) }, {
    canWrite: true, page, url: name => '#' + name
  })._flowloom;
  assert.doesNotMatch(root.html, /fl-theme|fl-dark|fl-force-light/);
  return { app, destroy() { app.destroy(); } };
}

for (const page of ['overview', 'services', 'capture', 'unknown', 'rules', 'routes']) harness(page).destroy();
assert.doesNotMatch(source + css, /fl-theme-|flowloom-theme|localStorage/);
assert.match(css, /html\[data-darkmode="true"\]/);
assert.match(css, /data-theme="dark"/);
for (const token of ['--surface', '--surface-overlay', '--surface-sunken', '--text', '--text-muted'])
  assert.ok(css.includes('var(' + token + ', '), token);
const plot = harness();
const rates = [[9000, 10, 20], [1500, 50, 100], [0, 60, 85]];
const chart = plot.app.trafficChart({ online: true, age: 1, rates });
assert.match(chart, /preserveAspectRatio="none"/);
assert.match(chart, /L833\.33 0\.00/, 'sample position must follow elapsed time');
assert.match(chart, /aria-valuetext="现在，下载 85 B\/s，上传 60 B\/s"/);
for (const data of [[], [[0, 0, 0]], [[0, 1, 1], [0, 3, 4]], [[1000, -1, 0], [0, 1, 1]]])
  assert.match(plot.app.trafficChart({ online: true, rates: data }), /fl-chart-placeholder/);
assert.match(plot.app.trafficChart({ online: true, age: 6, rates }), /fl-chart-placeholder/);
plot.destroy();

// Guard design tokens in both palettes, including controls on tinted panels.
function luminance(hex) {
  const rgb = hex.slice(1).split(hex.length === 4 ? /(?=.)/ : /(?=(?:..)+$)/).map(part => {
    const c = parseInt(part.length === 1 ? part + part : part, 16) / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
}
for (const selector of ['.fl-shell {\n  color-scheme: light;', '.fl-shell {\n  color-scheme: dark;']) {
  const block = css.slice(css.indexOf(selector) + selector.length).split('}')[0];
  const tokens = Object.fromEntries([...block.matchAll(/--fl-([\w-]+):\s*(?:var\(--[\w-]+,\s*)?(#[a-f\d]+)\)?;/gi)].map(m => [m[1], m[2]]));
  const pairs = ['ink', 'muted', 'primary', 'good', 'warn', 'danger', 'download', 'upload'].flatMap(name =>
    ['bg', 'panel', 'card'].map(bg => [name, bg]));
  pairs.push(['on-primary', 'primary'], ['primary', 'primary-2'], ['muted', 'primary-2']);
  for (const [fg, bg] of pairs) {
    const values = [luminance(tokens[fg]), luminance(tokens[bg])];
    const contrast = (Math.max(...values) + .05) / (Math.min(...values) + .05);
    assert.ok(contrast >= 4.5, [selector, fg, bg, contrast].join(' '));
  }
}
for (const pref of ['prefers-reduced-motion', 'prefers-contrast', 'prefers-reduced-transparency'])
  assert.ok(css.includes(pref), pref);
console.log('LuCI appearance inheritance, fallback contrast and chart timing passed');
