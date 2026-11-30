import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
const out = {};

await page.locator('.nav-item', { hasText: '所有任务' }).click();
for (const t of ['任务甲', '任务乙']) {
  await page.locator('.quick-add input').fill(t);
  await page.locator('.quick-add input').press('Enter');
  await page.waitForTimeout(300);
}
await page.locator('.task-row', { hasText: '任务甲' }).click();
await page.waitForTimeout(400);

// 改备注 → 失焦 → 保存条应仍在
await page.locator('.notes-input').fill('这是备注内容');
await page.waitForTimeout(300);
await page.locator('.title-input').click();
await page.waitForTimeout(600);
out.barAfterBlur = await page.locator('.notes-bar').count();
out.barText = await page.locator('.notes-bar').innerText();
out.barBox = await page.locator('.notes-bar').evaluate((el) => {
  const r = el.getBoundingClientRect();
  const d = document.querySelector('.detail').getBoundingClientRect();
  return { y: Math.round(r.y), bottom: Math.round(r.bottom), detailBottom: Math.round(d.bottom), fullWidth: Math.round(r.width) === Math.round(d.width) };
});
await page.screenshot({ path: 'shot-z1-bar.png' });

// 点保存
await page.locator('.notes-bar .btn-primary').click();
await page.waitForTimeout(500);
out.barAfterSave = await page.locator('.notes-bar').count();
out.noteSaved = await page.evaluate(() => document.querySelector('.notes-input').value);

// 再改备注 → 直接切到另一条任务，应自动落库到「任务甲」
await page.locator('.notes-input').fill('切任务前没点保存');
await page.waitForTimeout(300);
await page.locator('.task-row', { hasText: '任务乙' }).click();
await page.waitForTimeout(600);
await page.locator('.task-row', { hasText: '任务甲' }).click();
await page.waitForTimeout(500);
out.noteAfterSwitch = await page.locator('.notes-input').inputValue();

// 再改 → 关闭面板 → 重新打开应保留
await page.locator('.notes-input').fill('关闭面板前没点保存');
await page.waitForTimeout(300);
await page.locator('.detail-head-right .icon-btn').last().click();
await page.waitForTimeout(500);
await page.locator('.task-row', { hasText: '任务甲' }).click();
await page.waitForTimeout(500);
out.noteAfterClose = await page.locator('.notes-input').inputValue();

// 历史记录条数（不应刷出多条重复）
await page.locator('.detail-head-right .icon-btn').first().click();
await page.waitForTimeout(500);
out.history = await page.locator('.timeline-note').allInnerTexts().catch(() => []);
await page.screenshot({ path: 'shot-z2-history.png' });
await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
