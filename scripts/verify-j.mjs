import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.evaluate(() => localStorage.removeItem('todo.navWidth'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const out = {};
const rowBox = async (name) => await page.locator('.nav-sub[data-list-id]', { hasText: name }).first().boundingBox();

// 1. 普通点击仍然切视图
await page.locator('.nav-sub', { hasText: '家务采购' }).click();
await page.waitForTimeout(400);
out.viewAfterPlainClick = await page.locator('.nav-item.active .nav-label').innerText();

// 2. 按住刚好 200ms 后松手（没有位移）→ 视作取消，不应切视图、不应报错
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.waitForTimeout(300);
let b = await rowBox('家务采购');
await page.mouse.move(b.x + 40, b.y + b.height / 2);
await page.mouse.down();
await page.waitForTimeout(230);
await page.mouse.up();
await page.waitForTimeout(400);
out.viewAfterHoldRelease = await page.locator('.nav-item.active .nav-label').innerText();
out.toastCount = await page.locator('.toast').count();

// 3. 拖动期间截图（浮标 + 落点线 + 源行变淡）
const from = await rowBox('家务采购');
const to = await rowBox('任务');
await page.mouse.move(from.x + 40, from.y + from.height / 2);
await page.mouse.down();
await page.waitForTimeout(210);
await page.mouse.move(to.x + 40, to.y + 4, { steps: 10 });
await page.waitForTimeout(200);
await page.screenshot({ path: 'shot-j1-drag.png' });
out.draggingClass = await page.locator('.nav-item.dragging').count();
out.ghost = (await page.locator('.drag-ghost').count()) === 1;
await page.mouse.up();
await page.waitForTimeout(700);
out.viewAfterDrop = await page.locator('.nav-item.active .nav-label').innerText();
out.rootOrder = await page.locator('[data-group-id="__root__"] .nav-label').allInnerTexts();
out.toastAfterDrop = await page.locator('.toast').first().innerText().catch(() => '');

// 4. Esc 取消
const again = await rowBox('任务');
await page.mouse.move(again.x + 40, again.y + again.height / 2);
await page.mouse.down();
await page.waitForTimeout(210);
await page.mouse.move(again.x + 40, again.y + 60, { steps: 6 });
await page.waitForTimeout(120);
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
out.ghostAfterEsc = await page.locator('.drag-ghost').count();
out.dropLineAfterEsc = await page.locator('.drop-before, .drop-after').count();
await page.mouse.up();
await page.waitForTimeout(300);
out.bodyClassAfterEsc = await page.evaluate(() => document.body.classList.contains('reordering'));

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
