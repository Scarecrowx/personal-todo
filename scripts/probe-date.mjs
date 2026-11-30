import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.locator('.quick-add input').fill('探针');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);
const box = async (sel) => {
  const b = await page.locator(sel).first().boundingBox();
  return b ? { x: Math.round(b.x), w: Math.round(b.width), right: Math.round(b.x + b.width) } : null;
};
console.log(JSON.stringify({
  row: await box('.field-row'),
  control: await box('.field-control'),
  dateField: await box('.date-field'),
  segGroup: await box('.date-seg-group'),
  trigger: await box('.date-trigger'),
  time: await box('.input-time'),
  detail: await box('.detail'),
}, null, 2));
await browser.close();
