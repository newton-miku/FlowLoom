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

function harness(options = {}) {
  let mode = options.attr, stored = options.stored, onMedia, observer, renders = 0;
  const classes = new Set();
  const buttons = ['system', 'light', 'dark'].map(mode => ({
    getAttribute(name) { assert.equal(name, 'data-fl-action'); return 'theme-' + mode; },
    setAttribute(name, val) { assert.equal(name, 'aria-pressed'); this.pressed = val; }
  }));
  const shell = {
    classList: { toggle(key, enabled) { if (enabled) classes.add(key); else classes.delete(key); } },
    querySelectorAll(selector) { assert.equal(selector, '.fl-theme-choice'); return buttons; }
  };
  const root = {
    classList: { add() {} }, addEventListener() {},
    querySelector(sel) { return sel === '.fl-shell' ? shell : null; },
    querySelectorAll() { return []; },
    set innerHTML(html) { this.html = html; ++renders; }
  };
  const media = { matches: !!options.dark,
    addEventListener(type, handler) { assert.equal(type, 'change'); onMedia = handler; },
    removeEventListener(type, handler) { assert.equal(handler, onMedia); onMedia = null; }
  };
  const documentElement = {
    getAttribute(name) { assert.equal(name, 'data-darkmode'); return mode; }
  };
  const context = vm.createContext({
    FlowLoomModel: model, document: { documentElement },
    localStorage: {
      getItem(key) {
        assert.equal(key, 'flowloom-theme');
        if (options.blocked) throw Error('storage disabled');
        return stored;
      },
      setItem(key, value) {
        assert.equal(key, 'flowloom-theme');
        if (options.blocked) throw Error('storage disabled');
        stored = value;
      }
    },
    matchMedia(query) { assert.equal(query, '(prefers-color-scheme: dark)'); return media; },
    MutationObserver: class {
      constructor(callback) { observer = callback; }
      observe(doc, opts) {
        assert.equal(doc, documentElement);
        assert.deepEqual([...opts.attributeFilter], ['data-darkmode']);
      }
      disconnect() { observer = null; }
    },
    setInterval() { return 1; }, clearInterval() {}
  });
  context.window = context;
  vm.runInContext(source, context, { filename: 'render.js' });
  const app = context.FlowLoomUI.mount(root, { status: () => new Promise(() => {}) }, {
    canWrite: false, page: options.page, url: name => '#' + name
  })._flowloom;
  assert.equal((root.html.match(/class="fl-theme-choice"/g) || []).length, 3);
  assert.equal((root.html.match(/class="fl-theme-choice"[^>]+aria-pressed="true"/g) || []).length, 1);
  return {
    app, root, buttons, classes, stored: () => stored, renders: () => renders,
    host(value) { mode = value; observer(); }, media(value) { media.matches = value; onMedia(); },
    destroy() { app.destroy(); assert.equal(observer, null); assert.equal(onMedia, null); }
  };
}

const first = harness({ attr: 'false', dark: true, stored: 'invalid', page: 'overview' });
assert.match(first.root.html, /fl-native fl-system fl-force-light/);
first.host('true');
assert.ok(first.classes.has('fl-dark'));
first.media(false);
assert.ok(first.app.dark);
first.host(null);
assert.ok(!first.app.dark);
first.media(true);
assert.ok(first.app.dark);
first.app.action('theme-light');
assert.equal(first.stored(), 'light');
assert.deepEqual(first.buttons.map(b => b.pressed), ['false', 'true', 'false']);
first.host('true');
assert.ok(!first.app.dark);
first.app.action('theme-invalid');
assert.equal(first.stored(), 'light');
assert.equal(first.renders(), 1, 'changing the theme must not re-render the view');
first.destroy();

const next = harness({ stored: first.stored(), attr: 'true', page: 'capture' });
assert.match(next.root.html, /fl-native fl-force-light/);
next.app.action('theme-system');
assert.ok(next.app.dark);
next.host('false');
assert.ok(!next.app.dark);
next.destroy();
const blocked = harness({ blocked: true });
blocked.app.action('theme-dark');
assert.equal(blocked.stored(), undefined);
assert.ok(blocked.app.dark);
assert.ok(blocked.classes.has('fl-dark'));
blocked.destroy();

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
for (const selector of ['.fl-shell {', '.fl-shell.fl-dark {']) {
  const block = css.slice(css.indexOf(selector) + selector.length).split('}')[0];
  const tokens = Object.fromEntries([...block.matchAll(/--fl-([\w-]+):\s*(#[a-f\d]+);/gi)].map(m => [m[1], m[2]]));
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
console.log('LuCI and browser appearance, overrides, cleanup, contrast and chart timing passed');
