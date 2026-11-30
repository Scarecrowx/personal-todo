import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.locator('.quick-add input').fill('宽度探针');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);
const ctl = page.locator('.field-control');
console.log(JSON.stringify({
  control: await ctl.evaluate((el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), right: Math.round(r.right) }; }),
  kids: await ctl.evaluate((el) => Array.from(el.children).map((c) => {
    const r = c.getBoundingClientRect();
    return { cls: c.className, x: Math.round(r.x), w: Math.round(r.width), right: Math.round(r.right) };
  })),
  dateKids: await page.locator('.date-field').evaluate((el) => Array.from(el.children).map((c) => {
    const r = c.getBoundingClientRect();
    return { cls: c.className, w: Math.round(r.width), right: Math.round(r.right) };
  })),
}, null, 2));
await browser.close();
