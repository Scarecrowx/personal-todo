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

// 日期 + 时间都填上，看整行观感
await page.locator('.date-seg.y').click();
await page.keyboard.type('2026');
await page.keyboard.type('12');
await page.keyboard.type('05');
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
await page.locator('.time-seg.h').click();
await page.keyboard.type('18');
await page.keyboard.type('30');
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
out.dateSegs = await page.locator('.date-seg').evaluateAll((els) => els.map((e) => e.value));
out.timeSegs = await page.locator('.time-seg').evaluateAll((els) => els.map((e) => e.value));

// 备注改动 → 桌面保存条
await page.locator('.notes-input').fill('先拉数，再做同比和环比，最后写结论。');
await page.waitForTimeout(400);
out.barText = await page.locator('.notes-bar-text').innerText();
out.barBox = await page.locator('.notes-bar').boundingBox();
out.barPosition = await page.locator('.notes-bar').evaluate((el) => getComputedStyle(el).position);
await page.screenshot({ path: 'shot-t2-desktop-save.png' });
await page.locator('.notes-bar .btn-primary').click();
await page.waitForTimeout(400);
out.afterSave = await page.locator('.notes-bar').count();
await page.screenshot({ path: 'shot-t3-desktop-final.png' });
await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
