// SPDX-License-Identifier: GPL-2.0-only
// Local-only tests. All MAC suffixes are synthetic.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const identity = require('../htdocs/luci-static/resources/flowloom/identity.js');
const source = fs.readFileSync(require.resolve('../htdocs/luci-static/resources/flowloom/identity.js'), 'utf8');
const context = {window: {}};
vm.runInNewContext(source, context);
assert.ok(Buffer.byteLength(source) <= 65 * 1024);

function check(input, expected) {
  assert.deepEqual(identity.describe(input), expected, JSON.stringify(input));
  const browser = context.window.FlowLoomIdentity.describe(input);
  assert.deepEqual({...browser}, expected, JSON.stringify(input));
}

check({ hostname: 'Mi-10-Ultra', mac: 'cc:eb:5e:12:34:56' },
  { brand: '小米', type: '手机', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: '123456Station', mac: 'f0:ee:7a:12:34:56' },
  { brand: '苹果', type: '电脑', brand_source: 'oui', type_source: 'hostname' });
check({ hostname: 'ThinkPad-T14', mac: 'f0:ee:7a:12:34:56' },
  { brand: '联想', type: '电脑', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: 'midea_ac_01', mac: '80:76:c2:12:34:56' },
  { brand: '美的', type: '智能设备', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: 'uplus-haier-bedroom', mac: '04:e2:29:12:34:56' },
  { brand: '海尔', type: '智能设备', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: 'yeelink-light-1', mac: 'f8:24:41:12:34:56' },
  { brand: 'Yeelight', type: '智能设备', brand_source: 'oui', type_source: 'hostname' });
check({ hostname: 'lumi-acpartner-1', mac: '18:c2:3c:12:34:56' },
  { brand: 'Aqara', type: '智能设备', brand_source: 'oui', type_source: 'hostname' });
// Xiaomi OUI is the complete-device clue. Ecosystem hostnames retain their
// device class but cannot replace that brand without an explicit alias.
check({ hostname: 'lumi-acpartner-1', mac: 'cc:eb:5e:12:34:56' },
  { brand: '小米', type: '智能设备', brand_source: 'oui', type_source: 'hostname' });
check({ hostname: 'yeelink-light-1', mac: 'cc:eb:5e:12:34:56' },
  { brand: '小米', type: '智能设备', brand_source: 'oui', type_source: 'hostname' });
check({ hostname: 'mijia-airpurifier-1', mac: 'cc:eb:5e:12:34:56' },
  { brand: '小米', type: '智能设备', brand_source: 'oui', type_source: 'hostname' });
check({ hostname: 'AQARA_camera_1.local', mac: 'cc:eb:5e:12:34:56' },
  { brand: '小米', type: '摄像头', brand_source: 'oui', type_source: 'hostname' });
check({ hostname: 'Yeelight-Light', mac: 'cc:eb:5e:12:34:56' },
  { brand: '小米', type: '智能设备', brand_source: 'oui', type_source: 'hostname' });
check({ hostname: 'lumi-acpartner-1', mac: 'cc:eb:5e:12:34:56', alias: 'Aqara' },
  { brand: 'Aqara', type: '智能设备', brand_source: 'manual', type_source: 'hostname' });
check({ hostname: 'lumi-acpartner-1', mac: 'cc:eb:5e:12:34:56', private_mac: true },
  { brand: 'Aqara', type: '智能设备', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: 'yeelink-light-1', mac: '24:0a:c4:12:34:56' },
  { brand: 'Yeelight', type: '智能设备', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: 'lumi-acpartner-1', mac: '00:11:22:33:44:55' },
  { brand: 'Aqara', type: '智能设备', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: 'yeelink-light-1', mac: '00:11:22:33:44:55' },
  { brand: 'Yeelight', type: '智能设备', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: 'xiaomi-airpurifier-1', mac: 'f0:ee:7a:12:34:56' },
  { brand: '小米', type: '智能设备', brand_source: 'hostname', type_source: 'hostname' });
check({ hostname: 'xiaomi', mac: 'f0:ee:7a:12:34:56' },
  { brand: '苹果', type: '', brand_source: 'oui', type_source: '' });
check({ hostname: 'phone', mac: 'f0:ee:7a:12:34:56', kind: '笔记本' },
  { brand: '苹果', type: '笔记本', brand_source: 'oui', type_source: 'manual' });
check({ hostname: 'unknown-device', mac: 'f0:ee:7a:12:34:56', alias: '客厅小米手机' },
  { brand: '小米', type: '手机', brand_source: 'manual', type_source: 'manual' });
check({ hostname: 'unknown-device', mac: 'f0:ee:7a:12:34:56', alias: '客厅设备', kind: '其他' },
  { brand: '苹果', type: '其他', brand_source: 'oui', type_source: 'manual' });
check({ hostname: 'unknown-device', mac: '02:11:22:33:44:55' },
  { brand: '', type: '', brand_source: '', type_source: '' });
check({ hostname: 'unknown-device', mac: '01:11:22:33:44:55' },
  { brand: '', type: '', brand_source: '', type_source: '' });
check({ hostname: 'unknown-device', mac: 'f0:ee:7a:12:34:56', private_mac: true },
  { brand: '', type: '', brand_source: '', type_source: '' });
check({ hostname: 'unknown-device', mac: 'f0:ee:7a:12:34:56', private_mac: 'TRUE' },
  { brand: '', type: '', brand_source: '', type_source: '' });
check({ hostname: 'mixture-padlock', mac: 'cc:eb:5e:12:34:56' },
  { brand: '小米', type: '', brand_source: 'oui', type_source: '' });
check({ hostname: 'desktopish-tvroom', mac: 'f0:ee:7a:12:34:56' },
  { brand: '苹果', type: '', brand_source: 'oui', type_source: '' });
check({ hostname: 'foo.example.invalid', mac: 'f0:ee:7a:12:34:56' },
  { brand: '苹果', type: '', brand_source: 'oui', type_source: '' });

for (const [hostname, brand, type] of [
  ['XBOX', '微软', '游戏机'], ['PlayStation-5', '索尼', '游戏机'],
  ['Nintendo-Switch', '任天堂', '游戏机'], ['SteamDeck', 'Valve', '游戏机'],
  ['iPad-mini.local', '苹果', '平板'], ['Desk-MacBook-Air', '苹果', '电脑'],
  ['Apple-TV', '苹果', '电视'], ['Apple-Watch', '苹果', '手表'],
  ['HomePod-mini', '苹果', '音箱'], ['Galaxy-Tab-S8', '三星', '平板'],
  ['HUAWEI-MatePad-Pro', '华为', '平板'], ['HUAWEI-P50-Pro', '华为', '手机'],
  ['Redmi-Note-11', '小米', '手机'], ['Redmi-Pad', '小米', '平板'],
  ['Xiaomi-TV', '小米', '电视'], ['miwifi', '小米', '路由器'],
  ['xiaomi-camera-01', '小米', '摄像头'], ['HP-LaserJet-22', '惠普', '打印机'],
  ['DiskStation', '群晖', '存储设备'], ['QNAP-TS-253', '威联通', '存储设备']
]) check({hostname}, {brand, type, brand_source: 'hostname', type_source: 'hostname'});

for (const hostname of ['mixture', 'p1', 'box', 'switch', 'station', 'playstationary', 'xboxer',
  'lumi-acpartnerish', 'notiphone', 'chair', 'desktop-tv', 'not-an-ipadcase', 'pcie',
  'my-nascar', 'host.apple-tv.local', 'constructor', '__proto__', 'a'.repeat(256) + '-phone'])
  check({hostname}, {brand: '', type: '', brand_source: '', type_source: ''});

for (const [mac, brand] of [
  ['e0:06:30:00:00:00', '华为'], ['641B2F000000', '三星'], ['E4-40-97-00-00-00', 'OPPO'],
  ['8076.C200.0000', '美的'], ['04:E2:29:00:00:00', '海尔'], ['F46412000000', '索尼'],
  ['FC83C6000000', 'NRadio'], ['34F716000000', 'TP-Link'], ['001132000000', '群晖']
]) check({mac}, {brand, type: '', brand_source: 'oui', type_source: ''});

for (const mac of ['F1EE7A000000', 'F2EE7A000000', 'F3EE7A000000', 'F0EE7A', 'f0:ee-7a:00:00:00',
  'ff:ff:ff:ff:ff:ff', '001CBF000000', '240AC4000000', '000C29000000', '00163E000000'])
  check({mac, private_mac: false}, {brand: '', type: '', brand_source: '', type_source: ''});

// MAC registration is separate from the user-facing device identity.
assert.equal(identity.registrant({mac: '00:1c:bf:12:34:56'}), '英特尔');
assert.equal(identity.registrant({mac: '24:0a:c4:12:34:56'}), '乐鑫');
assert.equal(identity.registrant({mac: 'f0:ee:7a:12:34:56'}), '苹果');
assert.equal(identity.registrant({mac: '00:1c:bf:12:34:56', private_mac: true}), '');
assert.equal(identity.registrant({mac: '00:1c:bf:12:34:56', private_mac: 'TRUE'}), '');
assert.equal(identity.registrant({mac: '02:1c:bf:12:34:56'}), '');
assert.equal(identity.registrant({mac: '00:00:00:00:00:00'}), '');
assert.equal(identity.registrant({mac: 'bad'}), '');
assert.deepEqual(identity.describe({hostname: 'ThinkPad-T14', mac: '00:1c:bf:12:34:56'}),
  {brand: '联想', type: '电脑', brand_source: 'hostname', type_source: 'hostname'});

check({hostname: 'Xiaomi'}, {brand: '小米', type: '', brand_source: 'hostname', type_source: ''});
check({hostname: 'Xiaomi', private_mac: true, kind: '手表'},
  {brand: '小米', type: '手表', brand_source: 'hostname', type_source: 'manual'});
check({alias: 'ignored', hostname: 'iPhone', kind: '电视', private_mac: true},
  {brand: '苹果', type: '电视', brand_source: 'hostname', type_source: 'manual'});
check({alias: '我的电脑', hostname: 'iPhone', kind: '<script>'},
  {brand: '苹果', type: '电脑', brand_source: 'hostname', type_source: 'manual'});
check(null, {brand: '', type: '', brand_source: '', type_source: ''});
console.log('identity tests passed');
