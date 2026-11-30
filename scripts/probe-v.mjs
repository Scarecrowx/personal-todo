import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
await page.locator('.quick-add input').fill('探针');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);
await page.locator('.notes-input').fill('abc');
await page.waitForTimeout(400);
console.log(JSON.stringify(await page.evaluate(() => {
  const d = document.querySelector('.detail');
  const f = document.querySelector('.detail-foot');
  const b = document.querySelector('.notes-bar');
  return {
    detailCls: d?.className,
    matches: window.matchMedia('(max-width: 760px)').matches,
    footDisplay: f ? getComputedStyle(f).display : null,
    barPosition: b ? getComputedStyle(b).position : null,
  };
}), null, 2));
await browser.close();
