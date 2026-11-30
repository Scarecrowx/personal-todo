import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });

// 桌面
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.locator('.quick-add input').fill('写季度复盘');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);

// 日期：键盘输入
await page.locator('.date-seg.y').click();
await page.keyboard.type('2026');
await page.keyboard.type('12');
await page.keyboard.type('18');
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
// 时间：键盘输入
await page.locator('.time-seg.h').click();
await page.keyboard.type('18');
await page.keyboard.type('30');
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
// 备注改动 → 保存条
await page.locator('.notes-input').fill('先拉数据，再做同比与环比，最后写结论并发给团队。');
await page.waitForTimeout(400);
await page.screenshot({ path: 'final-1-detail.png' });

// 时间浮层
await page.locator('.time-field .time-trigger').click();
await page.waitForTimeout(350);
await page.screenshot({ path: 'final-2-time.png' });
await page.keyboard.press('Escape');
// 日历浮层
await page.locator('.date-field .date-trigger').click();
await page.waitForTimeout(350);
await page.screenshot({ path: 'final-3-calendar.png' });
await page.close();

// 移动端
const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
m.on('pageerror', (e) => errors.push('MOBILE: ' + e.message));
await m.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await m.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await m.reload({ waitUntil: 'networkidle' });
await m.waitForTimeout(1500);
await m.locator('.quick-add input').fill('语音输入一条任务');
await m.locator('.quick-add input').press('Enter');
await m.waitForTimeout(500);
await m.locator('.task-row').first().click();
await m.waitForTimeout(500);
await m.locator('.notes-input').fill('这段是语音输入进来的，没有回车键可按。');
await m.waitForTimeout(500);
await m.screenshot({ path: 'final-4-mobile-save.png' });
await m.locator('.time-field .time-trigger').click();
await m.waitForTimeout(350);
await m.screenshot({ path: 'final-5-mobile-time.png' });
await m.close();
await browser.close();
console.log(JSON.stringify({ errors }, null, 2));
