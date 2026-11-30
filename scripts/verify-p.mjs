import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
const out = {};
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.locator('.quick-add input').fill('半截日期测试');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(400);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);

// 只打年份，失焦应还原为空
await page.locator('.date-seg.y').click();
await page.keyboard.type('2027');
await page.locator('.title-input').click();
await page.waitForTimeout(500);
out.segsAfterPartialBlur = await page.locator('.date-seg').evaluateAll((els) => els.map((e) => e.value));
out.okAfterPartial = await page.locator('.date-ok').count();

// 完整输入后失焦应保存
await page.locator('.date-seg.y').click();
await page.keyboard.type('2027');
await page.locator('.date-seg.m').click();
await page.keyboard.type('05');
await page.locator('.date-seg.d').click();
await page.keyboard.type('09');
await page.locator('.title-input').click();
await page.waitForTimeout(600);
out.segsAfterFull = await page.locator('.date-seg').evaluateAll((els) => els.map((e) => e.value));
out.taskChip = await page.locator('.task-row').first().innerText();

// Esc 还原
await page.locator('.date-seg.d').click();
await page.keyboard.press('Control+a');
await page.keyboard.type('25');
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
out.dayAfterEsc = await page.locator('.date-seg.d').inputValue();
await page.screenshot({ path: 'shot-p1-final.png' });
await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
