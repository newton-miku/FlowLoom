// SPDX-License-Identifier: GPL-2.0-only
// No device, browser or icon archive is needed for this test.
'use strict';

const assert = require('node:assert/strict');
const { app, device, bind } = require('../htdocs/luci-static/resources/flowloom/icons.js');
const { services } = require('../../engine/rules/services.json');
const { apps, devices } = require('../../tools/icon_sources.json');

const resource = path => '/luci-static/resources/' + path;
const firmware = { firmware: true, resource };
const official = { official: true, resource };
const both = { ...firmware, ...official };
const generic = app({});
const placeholder = generic.match(/<svg .*<\/svg>/)[0];
const mapped = new Set();
const src = html => (html.match(/ src="([^"]+)"/) || [])[1];
const next = html => (html.match(/ data-fl-next="([^"]+)"/) || [])[1];

assert.equal(apps.length, services.length);
for (const [i, item] of services.entries()) {
  const row = apps[i];
  const html = app(item);
  assert.equal(row.id, item.id);
  assert.equal(row.name, item.name);
  assert.ok(html.includes('data-fl-icon="' + item.id + '"'), item.name);
  assert.ok(html.includes(placeholder), item.name);
  assert.doesNotMatch(html, /<img|<script|<image|href=|url\(|>\?<|null|undefined/);
  assert.equal(app(item, { resource }), html);
  const enhanced = app(item, official);
  assert.equal(src(enhanced), resource('flowloom/logos/' + row.file));
  assert.equal(app({ id: String(item.id) }, official), enhanced);
  assert.equal(app({ name: item.name.toUpperCase() }, official), enhanced);
  assert.equal(app({ id: item.id, name: '#' + item.id }, official), enhanced);
  assert.equal(app({ id: item.id, name: services[(i + 1) % services.length].name }, both), generic);
  assert.equal(src(app(item, both)), src(enhanced));
  const fallback = src(app(item, firmware));
  const previous = row.previous && resource('flowloom/logos/' + row.previous.file);
  assert.equal(next(app(item, both)), [previous, fallback].filter(Boolean).join(' ') || undefined);
  if (fallback) {
    assert.match(fallback, /^\/luci-static\/resources\/mwbehav\/(?:app\/\d+\.webp|icons\/\d+\.png)$/);
    assert.ok(!mapped.has(fallback), 'Conflicting firmware icon for ' + item.name);
    mapped.add(fallback);
  } else assert.equal(app(item, firmware), html);
}
assert.equal(mapped.size, 57);

for (const row of devices) {
  const img = device(row.name, official);
  assert.equal(src(img), resource('flowloom/logos/' + row.file));
  assert.equal(device(row.name.toLowerCase(), official), img);
  assert.equal(device(row.name, firmware), '');
  assert.equal(device(row.name, { official: 'true', resource }), '');
  assert.equal(device(row.name), '');
}
for (const name of ['无品牌', '小米手机', '英特尔', 'GSD Vietnam', '__proto__', null, [{}]])
  assert.equal(device(name, official), '');
assert.equal(app({ name: '  GoOGLE   DrIve  ' }, official), app({ id: 1058 }, official));
for (const item of [
  null, { name: 'team' }, { id: 0, name: 'Steam' }, { id: 1001, name: 'Private app' },
  { id: 9999, name: 'GitHub' }, { id: 1001, name: ['GitHub'] }, { id: '01001', name: 'GitHub' },
  { id: 1001, name: '#1002' }, { id: '__proto__', name: 'constructor' }, { id: 1001, name: 'Git Hub' },
  { id: [], name: 'GitHub' }, { name: '<img onerror="bad">', category: 'constructor' }
]) assert.equal(app(item, both), generic);
assert.equal(app({ id: 1001 }, { official: 1, firmware: 'true', resource }), app({ id: 1001 }));

for (const [id, file, host] of [
  [1013, '1013.png', 'static-res.qq.com'], [1053, '1053.ico', 'www.deepseek.com'],
  [1073, '1073.ico', 'www.wps.cn'], [1094, '1094.ico', 'teams.public.onecdn.static.microsoft'],
  [1122, '1122.png', 'www.gstatic.com'], [1127, '1127.png', 'staticcdn.oopz.cn'],
  [1109, '1109.ico', 'img.alicdn.com'], [1110, '1110.ico', 'cloudcache.tencent-cloud.com'],
  [1129, '1129.png', 'syncthing.net'], [1131, '1131.png', 'mirrors.tuna.tsinghua.edu.cn'],
  [1136, '1136.png', 'lf-luna.qishui.com'], [1140, '1140.ico', 'sf1-cdn-tos.douyinstatic.com'],
  [1160, '1160.png', 'cloud.dlife.cn'], [1185, '1185.ico', 'www.huorong.cn'],
  [1186, '1186.png', 'pc-cdn.soulapp.cn'], [1192, '1192.ico', 'monday.com'],
  [1196, '1196.jpg', 'is1-ssl.mzstatic.com'], [1215, '1215.ico', 'business.segmentfault.com'],
  [1237, '1237.ico', 'cms.boardmix.cn'], [1250, '1250.ico', 'ak.hypergryph.com'],
  [1251, '1251.jpg', 'is1-ssl.mzstatic.com'], [1252, '1252.ico', 'mc.kurogames.com'],
  [1259, '1259.png', 'honkaiimpact3.hoyoverse.com'], [1260, '1260.ico', 'tot.hoyoverse.com'],
  [1261, '1261.ico', 'wow.blizzard.cn'], [1262, '1262.ico', 'd4.blizzard.cn'],
  [1264, '1264.ico', 'ow.blizzard.cn'], [1281, '1281.png', 'cmsassets.rgpub.io'],
  [1299, '1299.png', 'pns.kurogames.com'], [1318, '1318.ico', 'ymzx.qq.com'],
  [2001, '2001.ico', 'cloudcache.tencent-cloud.com'], [2002, '2002.png', 'alidns.com'],
  [2003, '2003.png', 'dns.google'], [2004, '2004.ico', 'one.one.one.one'],
  [2100, '2100.png', 'help.mirrors.cernet.edu.cn']
]) {
  const row = apps.find(item => item.id === id);
  assert.equal(src(app({ id }, official)), resource('flowloom/logos/' + file));
  assert.equal(new URL(row.url).hostname, host);
  if (id === 2001) assert.match(new URL(row.url).pathname, /\/dnspod\.ico$/);
}
assert.match(app({ name: '地下城与勇士' }, firmware), /mwbehav\/app\/2109\.webp/);
assert.match(app({ name: '英雄联盟' }, firmware), /mwbehav\/icons\/2003\.png/);
assert.match(app({ name: '百度' }, firmware), /mwbehav\/app\/8001\.webp/);
for (const name of ['百度智能云', 'Google Public DNS', '网易邮箱', '三角洲行动', '金山文档', '微软', 'iCloud'])
  assert.doesNotMatch(app({ name }, firmware), /<img/);

const options = file => ({ ...both, files: { 1001: file } });
const github = { id: 1001 };
const ghLogo = resource('flowloom/logos/1001.ico');
const ghFirmware = resource('mwbehav/app/8087.webp');
for (const file of ['github.ico', 'github_2.svg', 'gh2.jpg', 'gh.dark.png', 'github-small.WEBP']) {
  const html = app(github, options(file));
  assert.equal(src(html), resource('flowloom/icons/' + file));
  assert.equal(next(html), ghLogo + ' ' + ghFirmware);
  assert.doesNotMatch(html, /onerror|onclick/);
}
for (const file of ['bad.exe', 'a.png?x', '../a.ico', 'a\\b.png', 'dir/name.webp', '//bad/icon.jpg',
    '.hidden.ico', 'x..jpg', 'a" onerror="x.svg', 'a%2fb.ico', 'x'.repeat(150) + '.png', ['test.png']])
  assert.equal(app(github, options(file)), app(github, both));
assert.equal(app(github, { ...both, files: Object.create({ 1001: 'bad.png' }) }), app(github, both));
for (const fn of [() => { throw new Error(); }, path => '//remote/' + path, path => '/a/../' + path,
    path => '/x"' + path, path => 'data:' + path, path => '/else' + path, path => '//x/./' + path]) {
  assert.equal(app(github, { ...options('good.png'), resource: fn }), app(github));
  assert.equal(device('小米', { ...official, resource: fn }), '');
}

let onError, onLoad;
const root = { addEventListener(type, fn, capture) {
  assert.equal(capture, true);
  if (type === 'load') {
    assert.equal(onLoad, undefined, 'bind should be idempotent');
    onLoad = fn;
    return;
  }
  assert.equal(type, 'error');
  assert.equal(onError, undefined, 'bind should be idempotent');
  onError = fn;
} };
bind(root);
bind(root);
function picture(html) {
  const attrs = new Map([['data-fl-img', ''], ['src', src(html)], ['data-fl-next', next(html)]]);
  return {
    tagName: 'IMG',
    hasAttribute: name => attrs.has(name),
    getAttribute: name => attrs.get(name),
    setAttribute(name, value) { attrs.set(name, value); },
    removeAttribute(name) { attrs.delete(name); },
    remove() { this.removed = true; }
  };
}
onError({ target: { tagName: 'IMG', hasAttribute: () => false } });
for (const row of apps.filter(x => x.previous)) {
  const icon = picture(app(row, both));
  assert.equal(icon.getAttribute('src'), resource('flowloom/logos/' + row.file));
  onLoad({ target: icon });
  assert.ok(icon.hasAttribute('data-fl-loaded'));
  onError({ target: icon });
  assert.ok(!icon.hasAttribute('data-fl-loaded'));
  assert.equal(icon.getAttribute('src'), resource('flowloom/logos/' + row.previous.file));
  assert.equal(src(app(row, both)), icon.getAttribute('src'));
}
const custom = options('github.ico');
const image = picture(app(github, custom));
const concurrent = picture(app(github, custom));
onError({ target: image });
assert.equal(image.getAttribute('src'), ghLogo);
assert.equal(image.getAttribute('data-fl-next'), ghFirmware);
assert.equal(app(github, custom), app(github, both));
onError({ target: image });
assert.equal(image.getAttribute('src'), ghFirmware);
assert.ok(!image.hasAttribute('data-fl-next'));
assert.equal(app(github, custom), app(github, firmware));
onError({ target: concurrent });
assert.equal(concurrent.getAttribute('src'), ghFirmware);
onError({ target: image });
assert.ok(image.removed);
assert.equal(app(github, custom), app(github));
assert.equal(app(github, both), app(github));
assert.match(app(github, options('replacement.ico')), /replacement\.ico/);
assert.match(app({ id: 1101 }, firmware), /mwbehav\/app\/2109\.webp/);
const phone = picture(device('小米', official));
onError({ target: phone });
assert.ok(phone.removed);
assert.equal(device('小米', official), '');

console.log(apps.length + ' service icons, ' + devices.length + ' device brands, ' +
  mapped.size + ' firmware mappings and image fallbacks passed');
