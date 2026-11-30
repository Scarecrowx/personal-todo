import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.locator('.quick-add input').fill('时间选择器测试');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);
const box = async (sel) => {
  const b = await page.locator(sel).first().boundingBox();
  return b ? { x: Math.round(b.x), w: Math.round(b.width), right: Math.round(b.x + b.width) } : null;
};
const row = page.locator('.field-row').nth(2);
const line = await row.boundingBox();
const parts = await row.evaluate((el) => Array.from(el.children).map((c) => {
  const r = c.getBoundingClientRect();
  return { cls: c.className, x: Math.round(r.x), w: Math.round(r.width), right: Math.round(r.right) };
}));
console.log(JSON.stringify({
  detail: await box('.detail'),
  row: { x: Math.round(line.x), w: Math.round(line.width), right: Math.round(line.right) },
  parts,
}, null, 2));
// 打开时间浮层
await page.locator('.date-trigger').nth(1).click();
await page.waitForTimeout(350);
const pop = await page.locator('.tp-pop').boundingBox();
console.log(JSON.stringify({ pop: { x: Math.round(pop.x), y: Math.round(pop.y), w: Math.round(pop.width), h: Math.round(pop.height), right: Math.round(pop.x + pop.width) } }, null, 2));
await page.screenshot({ path: 'shot-t1-time.png' });
await browser.close();
console.log(JSON.stringify({ errors }, null, 2));
