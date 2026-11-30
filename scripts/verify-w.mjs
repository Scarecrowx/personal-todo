import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
const out = {};
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.locator('.quick-add input').fill('写季度复盘');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);

// 用日历选 12 月 18 日
await page.locator('.date-field .date-trigger').click();
await page.waitForTimeout(300);
await page.locator('.dp-nav').nth(1).click();
await page.waitForTimeout(200);
await page.locator('.dp-day:not(.other)', { hasText: /^18$/ }).first().click();
await page.waitForTimeout(400);
out.date = await page.locator('.date-seg').evaluateAll((els) => els.map((e) => e.value));

// 再打开日历，应停在该月且该日选中
await page.locator('.date-field .date-trigger').click();
await page.waitForTimeout(300);
out.title = await page.locator('.dp-title').innerText();
out.selected = await page.locator('.dp-day.sel').innerText();
await page.screenshot({ path: 'shot-w1-cal.png' });
await page.keyboard.press('Escape');

// 时间：选 14 / 30
await page.locator('.time-field .time-trigger').click();
await page.waitForTimeout(300);
await page.locator('.tp-list').first().locator('.tp-item', { hasText: /^14$/ }).click();
await page.waitForTimeout(150);
await page.locator('.tp-list').nth(1).locator('.tp-item', { hasText: /^30$/ }).click();
await page.waitForTimeout(400);
out.time = await page.locator('.time-seg').evaluateAll((els) => els.map((e) => e.value));

// 再打开时间浮层，选中项应高亮并滚到中间
await page.locator('.time-field .time-trigger').click();
await page.waitForTimeout(350);
out.sel = await page.locator('.tp-item.sel').allInnerTexts();
out.scroll = await page.locator('.tp-list').first().evaluate((el) => Math.round(el.scrollTop));
await page.screenshot({ path: 'shot-w2-time.png' });
await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
