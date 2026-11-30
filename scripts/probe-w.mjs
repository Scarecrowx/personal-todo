import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
for (const w of [360, 390, 430]) {
  const page = await browser.newPage({ viewport: { width: w, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
  await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1300);
  await page.locator('.quick-add input').fill('窄屏 ' + w);
  await page.locator('.quick-add input').press('Enter');
  await page.waitForTimeout(400);
  await page.locator('.task-row').first().click();
  await page.waitForTimeout(400);
  const info = await page.evaluate(() => {
    const row = document.querySelectorAll('.field-row')[2];
    const ctl = row.querySelector('.field-control');
    const date = row.querySelector('.date-field');
    const time = row.querySelector('.time-field');
    const r = row.getBoundingClientRect();
    return {
      rowRight: Math.round(r.right),
      ctlRight: Math.round(ctl.getBoundingClientRect().right),
      dateW: Math.round(date.getBoundingClientRect().width),
      timeW: Math.round(time.getBoundingClientRect().width),
      overflow: Math.round(time.getBoundingClientRect().right - r.right),
      scrollW: document.querySelector('.detail-scroll')?.scrollWidth,
      clientW: document.querySelector('.detail-scroll')?.clientWidth,
    };
  });
  console.log(w, JSON.stringify(info));
  await page.screenshot({ path: `shot-w-${w}.png` });
  await page.close();
}
await browser.close();
