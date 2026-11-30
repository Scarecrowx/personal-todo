import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
await page.locator('.quick-add input').fill('软键盘抬升测试');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(500);
await page.locator('.task-row').first().click();
await page.waitForTimeout(500);
await page.locator('.notes-input').fill('语音输入内容');
await page.waitForTimeout(400);

const read = () => page.locator('.notes-bar').evaluate((el) => ({
  bottom: getComputedStyle(el).bottom,
  y: Math.round(el.getBoundingClientRect().bottom),
}));
const before = await read();

// 模拟软键盘弹出：可视视口只剩 380px（键盘占 464px）
await page.evaluate(() => {
  const vv = window.visualViewport;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => 380 });
  vv.dispatchEvent(new Event('resize'));
});
await page.waitForTimeout(300);
const after = await read();
await page.screenshot({ path: 'shot-y1-kb.png' });

// 键盘收起
await page.evaluate(() => {
  const vv = window.visualViewport;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => 844 });
  vv.dispatchEvent(new Event('resize'));
});
await page.waitForTimeout(300);
const restored = await read();
await browser.close();
console.log(JSON.stringify({ before, after, restored, errors }, null, 2));
