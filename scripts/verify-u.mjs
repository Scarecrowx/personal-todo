import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
const out = {};
await page.locator('.quick-add input').fill('合并保存');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);

// 已有一步
await page.locator('.step-add input').fill('原步骤');
await page.locator('.step-confirm').click();
await page.waitForTimeout(400);

// 同时改标题、备注、步骤文本，并在输入框里留着一条新步骤
await page.locator('.title-input').fill('合并保存（已改标题）');
await page.locator('.notes-input').fill('备注也改了');
await page.locator('.step-input').first().fill('原步骤（改）');
await page.locator('.step-add input').fill('新增步骤');
await page.waitForTimeout(400);
out.barText = await page.locator('.notes-bar-text').innerText();
await page.locator('.notes-bar .btn-primary').click();
await page.waitForTimeout(700);
out.title = await page.locator('.title-input').inputValue();
out.notes = await page.locator('.notes-input').inputValue();
out.steps = await page.locator('.step-input').evaluateAll((els) => els.map((e) => e.value));
out.barAfter = await page.locator('.notes-bar').count();

// 刷新后仍在（真的落库了）
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1600);
await page.locator('.task-row').first().click();
await page.waitForTimeout(500);
out.afterReload = {
  title: await page.locator('.title-input').inputValue(),
  notes: await page.locator('.notes-input').inputValue(),
  steps: await page.locator('.step-input').evaluateAll((els) => els.map((e) => e.value)),
};
await page.locator('.detail-head-right .icon-btn').first().click();
await page.waitForTimeout(500);
out.history = await page.locator('.timeline-note').allInnerTexts().catch(() => []);
await page.screenshot({ path: 'shot-u1-merged.png' });
await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
