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
await page.locator('.quick-add input').fill('时间与日期');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);

// 日期弹层：图标是否正常
await page.locator('.date-trigger').first().click();
await page.waitForTimeout(300);
out.dateNavIcons = await page.locator('.dp-nav svg path').evaluateAll((els) => els.map((e) => (e.getAttribute('d') || '').slice(0, 18)));
await page.screenshot({ path: 'shot-r1-datepop.png' });
await page.keyboard.press('Escape');

// 时间：键盘输入 09:30，Enter
await page.locator('.time-seg.h').click();
await page.keyboard.type('09');
out.cursorAfterHour = await page.evaluate(() => document.activeElement?.className);
await page.keyboard.type('30');
await page.keyboard.press('Enter');
await page.waitForTimeout(400);
out.timeAfterType = await page.locator('.time-seg').evaluateAll((els) => els.map((e) => e.value));

// 时间弹层：选 14 时 + 45 分，应只写一条记录
await page.locator('.time-field .time-trigger').click();
await page.waitForTimeout(300);
out.tpSelected = await page.locator('.tp-item.sel').allInnerTexts();
await page.locator('.tp-list').first().locator('.tp-item', { hasText: /^14$/ }).click();
await page.waitForTimeout(200);
await page.locator('.tp-list').nth(1).locator('.tp-item', { hasText: /^45$/ }).click();
await page.waitForTimeout(500);
out.timeAfterPick = await page.locator('.time-seg').evaluateAll((els) => els.map((e) => e.value));
out.tpClosed = await page.locator('.tp-pop').count();

// 历史记录
await page.locator('.detail-head-right .icon-btn').first().click();
await page.waitForTimeout(500);
out.history = await page.locator('.timeline-note').allInnerTexts().catch(() => []);
await page.screenshot({ path: 'shot-r2-history.png' });
await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
