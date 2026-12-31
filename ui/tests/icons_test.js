// SPDX-License-Identifier: GPL-2.0-only
// No device, browser or icon archive is needed for this test.
'use strict';

const assert = require('node:assert/strict');
const { app, bind } = require('../htdocs/luci-static/resources/flowloom/icons.js');
const { services } = require('../../engine/rules/services.json');

const resource = path => '/luci-static/resources/' + path;
const firmware = { firmware: true, resource };
const vector = item => app(item).match(/<svg .*<\/svg>/)[0];
const generic = app({});
const mapped = new Set();

for (const item of services) {
  const html = app(item);
  assert.ok(html.startsWith('<span class="fl-app-icon" aria-hidden="true" data-fl-icon="' + item.id + '">'), item.name);
  assert.ok(html.includes('<svg viewBox="0 0 32 32"'), item.name);
  assert.ok(html.includes('translate(4 4)'), item.name);
  assert.doesNotMatch(html, /<img|<script|<image|href=|url\(|>\?<|null|undefined/);
  assert.equal(app({ id: String(item.id) }), html);
  assert.equal(app({ name: item.name.toUpperCase() }), html);
  assert.equal(app(item, { resource }), html);
  const enhanced = app(item, firmware);
  const src = enhanced.match(/ src="([^"]+)"/);
  if (src) {
    assert.ok(enhanced.includes(vector(item)));
    assert.match(src[1], /^\/luci-static\/resources\/mwbehav\/(?:app\/\d+\.webp|icons\/\d+\.png)$/);
    assert.ok(!mapped.has(src[1]), 'Conflicting firmware icon for ' + item.name);
    mapped.add(src[1]);
  } else assert.equal(enhanced, html);
}

for (const category of ['游戏', 'DNS']) {
  const group = services.filter(x => x.category === category);
  assert.equal(new Set(group.map(vector)).size, group.length, category + ' service-specific artwork');
}
assert.equal(app({ name: '  GoOGLE   DrIve  ' }), app({ id: 1058 }));
assert.equal(app({ name: 'team' }), generic); // dropping literal s would have matched Steam
assert.equal(app({ id: 0, name: 'Steam' }, firmware), generic);
assert.equal(app({ id: 1001, name: 'Private app' }, firmware), generic);
assert.equal(app({ name: 'GitHub', id: 9999 }, firmware), app({ id: 1001 }, firmware));
assert.equal(app({ id: 1001, name: '#1001' }), app({ id: 1001 }));
assert.equal(app({ name: '<img onerror="bad">', category: 'constructor' }, firmware), generic);
assert.equal(app({ id: '__proto__', name: 'constructor' }, firmware), generic);
assert.equal(app(null), generic);
assert.equal(app({ id: 1001 }, { firmware: 'true', resource }), app({ id: 1001 }));

assert.match(app({ name: '地下城与勇士' }, firmware), /mwbehav\/app\/2109\.webp/);
assert.match(app({ name: '英雄联盟' }, firmware), /mwbehav\/icons\/2003\.png/);
assert.match(app({ name: '百度' }, firmware), /mwbehav\/app\/8001\.webp/);
for (const name of ['百度智能云', 'Google Public DNS', '网易邮箱', '三角洲行动', '金山文档', '微软', 'iCloud'])
  assert.doesNotMatch(app({ name }, firmware), /<img/);

const options = file => ({ ...firmware, files: { 1001: file } });
const github = { id: 1001 };
for (const file of ['github.ico', 'github_2.svg', 'gh2.jpg', 'gh.dark.png', 'github-small.WEBP']) {
  const html = app(github, options(file));
  assert.ok(html.includes(' src="' + resource('flowloom/icons/' + file) + '"'));
  assert.ok(html.includes(' data-fl-next="' + resource('mwbehav/app/8087.webp') + '"'));
  assert.doesNotMatch(html, /onerror|onclick/);
}
for (const file of ['bad.exe', 'a.png?x', '../a.ico', 'a\\b.png', 'dir/name.webp', '//bad/icon.jpg',
    '.hidden.ico', 'x..jpg', 'a" onerror="x.svg', 'a%2fb.ico', 'x'.repeat(150) + '.png', ['test.png']])
  assert.equal(app(github, options(file)), app(github, firmware));
assert.equal(app(github, { ...firmware, files: Object.create({ 1001: 'bad.png' }) }), app(github, firmware));
for (const fn of [() => { throw new Error(); }, path => '//remote/' + path, path => '/a/../' + path,
    path => '/x"' + path, path => 'data:' + path, path => '/else' + path])
  assert.equal(app(github, { ...options('good.png'), resource: fn }), app(github));

let onError;
const root = { addEventListener(type, fn, capture) {
  assert.equal(type, 'error');
  assert.equal(capture, true);
  assert.equal(onError, undefined, 'bind should be idempotent');
  onError = fn;
} };
bind(root);
bind(root);
const custom = options('github.ico');
const attrs = new Map([['data-fl-img', ''], ['src', resource('flowloom/icons/github.ico')],
  ['data-fl-next', resource('mwbehav/app/8087.webp')]]);
const image = {
  tagName: 'IMG',
  hasAttribute: name => attrs.has(name),
  getAttribute: name => attrs.get(name),
  setAttribute(name, value) { attrs.set(name, value); },
  removeAttribute(name) { attrs.delete(name); },
  remove() { this.removed = true; }
};
onError({ target: { tagName: 'IMG', hasAttribute: () => false } });
onError({ target: image });
assert.ok(!image.removed);
assert.equal(attrs.get('src'), resource('mwbehav/app/8087.webp'));
assert.ok(!attrs.has('data-fl-next'));
assert.equal(app(github, custom), app(github, firmware));
onError({ target: image });
assert.ok(image.removed);
assert.equal(app(github, custom), app(github));
assert.equal(app(github, firmware), app(github));
assert.match(app(github, options('replacement.ico')), /replacement\.ico/);
assert.match(app({ id: 1101 }, firmware), /mwbehav\/app\/2109\.webp/);

console.log(services.length + ' local badges, ' + mapped.size + ' firmware mappings and image fallbacks passed');
