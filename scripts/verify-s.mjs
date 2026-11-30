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
await page.locator('.quick-add input').fill('移动端保存测试');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(500);
await page.locator('.task-row').first().click();
await page.waitForTimeout(500);

// 模拟语音输入：直接写入备注（不按任何回车）
await page.locator('.notes-input').fill('语音输入的一段备注，没有回车键可以按');
await page.waitForTimeout(400);
out.barVisible = await page.locator('.notes-bar').isVisible();
out.barBox = await page.locator('.notes-bar').boundingBox();
out.barText = await page.locator('.notes-bar-text').innerText();
out.footerHidden = await page.locator('.detail-foot').isVisible();
out.titlePill = await page.locator('.title-pill').count();
await page.screenshot({ path: 'shot-s1-mobile-save.png' });

// 点保存（不依赖回车）
await page.locator('.notes-bar .btn-primary').click();
await page.waitForTimeout(500);
out.barAfterSave = await page.locator('.notes-bar').count();
out.notesSaved = await page.locator('.notes-input').inputValue();

// 步骤：改文本后底部条是否出现「1 处步骤」，点保存一次写入
await page.locator('.step-add input').fill('第一步');
await page.locator('.step-confirm').click();
await page.waitForTimeout(400);
await page.locator('.step-input').first().fill('第一步（改过）');
await page.waitForTimeout(300);
out.barTextStep = await page.locator('.notes-bar-text').innerText();
await page.locator('.notes-bar .btn-primary').click();
await page.waitForTimeout(500);
out.stepSaved = await page.locator('.step-input').first().inputValue();
out.barAfterStepSave = await page.locator('.notes-bar').count();

// 撤销：改了不该留的内容，点撤销应还原
await page.locator('.notes-input').fill('这段不要了');
await page.waitForTimeout(300);
await page.locator('.notes-bar .btn').first().click();
await page.waitForTimeout(400);
out.notesAfterRevert = await page.locator('.notes-input').inputValue();
out.barAfterRevert = await page.locator('.notes-bar').count();
await page.screenshot({ path: 'shot-s2-mobile-after.png' });
await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
