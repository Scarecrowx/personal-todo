import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.locator('.quick-add input').fill('保存条位置探针');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);

// 未改动时：有没有保存条
console.log('未改动 save-bar 数量:', await page.locator('.notes-bar').count());
await page.screenshot({ path: 'shot-sb0-before.png' });

// 备注聚焦但未改
await page.locator('.notes-input').click();
await page.waitForTimeout(300);
console.log('聚焦未改 save-bar 数量:', await page.locator('.notes-bar').count());

// 改一个字
await page.locator('.notes-input').type('测试');
await page.waitForTimeout(400);
console.log('改动后 save-bar 数量:', await page.locator('.notes-bar').count());
const info = await page.evaluate(() => {
  const bar = document.querySelector('.notes-bar');
  const detail = document.querySelector('.detail');
  const notes = document.querySelector('.notes-input');
  const foot = document.querySelector('.detail-foot');
  const r = (el) => { const b = el.getBoundingClientRect(); return { y: Math.round(b.y), bottom: Math.round(b.bottom), h: Math.round(b.height) }; };
  return { bar: bar ? r(bar) : null, detail: r(detail), notes: r(notes), foot: foot ? r(foot) : null, barStyle: bar ? { pos: getComputedStyle(bar).position, margin: getComputedStyle(bar).margin } : null };
});
console.log(JSON.stringify(info, null, 2));
await page.screenshot({ path: 'shot-sb1-dirty.png' });

// 点别处（失焦）后还在吗
await page.locator('.title-input').click();
await page.waitForTimeout(600);
console.log('失焦后 save-bar 数量:', await page.locator('.notes-bar').count());
console.log('失焦后备注值:', await page.locator('.notes-input').inputValue());
await page.screenshot({ path: 'shot-sb2-blur.png' });
await browser.close();
