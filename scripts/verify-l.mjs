import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  hasTouch: true,
  isMobile: true,
});
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.evaluate(() => localStorage.removeItem('todo.navWidth'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const out = {};
out.resizerInNarrow = await page.locator('.nav-resizer').count();
await page.locator('.topbar .nav-toggle').click();
await page.waitForTimeout(450);
out.drawerWidth = Math.round((await page.locator('.nav-wrap').boundingBox()).width);
out.groups = await page.locator('[data-group-block]').evaluateAll((els) => els.map((e) => e.querySelector('.group-title span')?.textContent));
await page.screenshot({ path: 'shot-k2-narrow.png' });

// 触摸长按后拖动：清单「任务」拖到「生活」分组
const row = page.locator('.nav-sub[data-list-id]', { hasText: '任务' }).first();
const rb = await row.boundingBox();
const lifeZone = await page.locator('[data-group-block]', { hasText: '生活' }).locator('.list-zone').boundingBox();
await page.touchscreen.tap(rb.x + 40, rb.y + rb.height / 2); // 先确认点得到（会切视图）
await page.waitForTimeout(400);
await page.locator('.topbar .nav-toggle').click();
await page.waitForTimeout(400);
const rb2 = await row.boundingBox();
const lifeZone2 = await page.locator('[data-group-block]', { hasText: '生活' }).locator('.list-zone').boundingBox();
await page.mouse.move(rb2.x + 40, rb2.y + rb2.height / 2);
await page.mouse.down();
await page.waitForTimeout(240);
out.ghostNarrow = await page.locator('.drag-ghost').count();
await page.mouse.move(lifeZone2.x + 40, lifeZone2.y + lifeZone2.height - 2, { steps: 8 });
await page.waitForTimeout(200);
await page.mouse.up();
await page.waitForTimeout(700);
out.toast = await page.locator('.toast').first().innerText().catch(() => '');
out.rootLeft = await page.locator('[data-group-id="__root__"] [data-list-id] .nav-label').allInnerTexts();

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
