// SPDX-License-Identifier: GPL-2.0-only
// Exercise the real component with synthetic counters in an offline browser.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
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

async function check(browser, width, colorScheme) {
  const touch = width <= 390;
  const page = await browser.newPage({ viewport: { width, height: 1000 }, hasTouch: touch, colorScheme, offline: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(demo);
  const card = page.locator('.fl-category-card');
  await card.locator('.fl-donut-item[data-fl-access]').first().waitFor();
  const initial = await card.boundingBox();
  await page.evaluate(() => {
    const host = document.querySelector('.fl-root');
    const app = host._flowloom;
    const known = ['视频', '聊天', '游戏', '生活', '下载', '办公'];
    const shares = [110, 45, 12, 5, 3, 2];
    const many = known.map((name, index) => ({ name, value: BigInt(shares[index] * 100) }));
    for (let i = 0; i < 100; i++) many.push({ name: '低频分类' + i, value: 3n });
    many.push({ name: '未识别', unknown: true, value: 82000n });
    const long = [{ name: '很长的分类名称及特殊字符<&>', value: 10000000n }, { name: '视频', value: 1n }];
    window.show = mode => {
      const categories = mode === 'long' ? long : mode === 'many' ? many : [];
      const total = categories.reduce((sum, row) => sum + row.value, 0n);
      const body = app.categoryBars({ categories, total, countOnly: mode === 'count', matched: mode !== 'invalid' }, mode === 'loading');
      const current = host.querySelector('.fl-category-card');
      if (!current) throw new Error('category card missing');
      current.outerHTML = body;
    };
  });
  const shot = async suffix => {
    if (screenshots) await card.screenshot({ path: path.join(screenshots, 'category-' + width + '-' + colorScheme + '-' + suffix + '.png') });
  };
  for (const mode of ['loading', 'empty', 'count', 'invalid', 'long', 'many']) {
    await page.evaluate(mode => window.show(mode), mode);
    const bounds = await card.boundingBox();
    assert.deepEqual([bounds.width, bounds.height], [initial.width, initial.height], width + ' ' + mode + ' changed card size');
    const content = await card.innerText();
    assert.doesNotMatch(content, /滚动|今天|NaN|undefined/);
    if (mode === 'loading') assert.equal(await card.locator('.fl-donut-item').count(), 8);
    if (mode === 'empty') assert.match(content, /暂无已分类流量/);
    if (mode === 'count') assert.match(content, /仅计数模式/);
    if (mode === 'invalid') assert.match(content, /没有提供可核对/);
    if (mode === 'long') {
      assert.match(content, /<0\.1%/);
      assert.match(content, />99\.9%/);
      assert.match(await card.locator('.fl-donut-item').first().getAttribute('title'), /名称及特殊字符<&>/);
      const dash = await card.locator('.fl-donut-segment').last().getAttribute('stroke-dasharray');
      assert.ok(Math.abs(parseFloat(dash) - 100 / 10000001) < 1e-12);
    }
    if (mode === 'many') {
      const labels = await card.locator('.fl-donut-item span').allTextContents();
      assert.deepEqual(labels, ['未识别', '视频', '聊天', '游戏', '生活', '下载', '办公', '其他已识别']);
      assert.deepEqual(await card.locator('.fl-donut-item b').allTextContents(),
        ['82%', '11%', '4.5%', '1.2%', '0.5%', '0.3%', '0.2%', '0.3%']);
      assert.equal(await card.locator('.fl-donut-center strong').innerText(), '97.7 KiB');
      const values = await card.locator('.fl-donut-segment').evaluateAll(list =>
        list.map(el => parseFloat(el.getAttribute('stroke-dasharray'))));
      assert.ok(Math.abs(values.reduce((x, y) => x + y, 0) - 100) < 1e-10);
    }
    const actual = await card.evaluate(el => {
      const children = [...el.querySelectorAll('.fl-donut-layout, .fl-donut-legend, .fl-donut-item, .fl-donut-item b')];
      return children.filter(e => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1 ||
        /auto|scroll/.test(getComputedStyle(e).overflowY)).map(e => e.className);
    });
    assert.deepEqual(actual, [], width + ' ' + mode + ' overflow');
    if (mode === 'loading' || mode === 'long') await shot(mode);
  }
  const metrics = () => card.evaluate(el => {
    const rect = t => el.querySelector(t).getBoundingClientRect();
    const contents = [...el.querySelectorAll('.fl-donut-item span')];
    return { panel: Math.round(rect('.fl-donut-layout').width), list: Math.round(rect('.fl-donut-legend').width),
      row: Math.round(rect('.fl-donut-item').height), clipped: contents.filter(x => x.scrollWidth > x.clientWidth + 1).length };
  });
  const one = await metrics();
  assert.equal(one.clipped, 0);
  assert.ok(one.row >= (touch ? 44 : 30));
  await shot('single');
  // Compare alternate columns at the *same* measured panel width.
  await page.addStyleTag({ content: '.fl-category-card .fl-donut-legend{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:12px}' });
  const two = await metrics();
  await shot('double');
  assert.deepEqual(errors, []);
  await page.close();
  console.log(width, colorScheme, 'single', one, 'two-column clipped', two.clipped);
}

(async () => {
  const browser = await chromium.launch({ executablePath });
  try {
    for (const width of [1440, 1120, 390, 320]) for (const mode of ['light', 'dark']) await check(browser, width, mode);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
