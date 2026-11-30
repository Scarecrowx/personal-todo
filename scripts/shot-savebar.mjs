import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1180, height: 800 }, deviceScaleFactor: 2 });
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
// 空备注：看占位提示
await page.screenshot({ path: 'save-empty.png' });
// 改备注：看底栏
await page.locator('.notes-input').click();
await page.locator('.notes-input').type('先拉数据，再做同比与环比，最后写结论。');
await page.locator('.title-input').click();
await page.waitForTimeout(400);
await page.screenshot({ path: 'save-dirty.png' });
await browser.close();
