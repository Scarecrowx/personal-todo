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
const navW = async () => Math.round((await page.locator('.nav-wrap').boundingBox()).width);
const sep = page.locator('.nav-resizer');
out.resizerExists = await sep.count();
out.widthDefault = await navW();
out.aria = {
  now: await sep.getAttribute('aria-valuenow'),
  min: await sep.getAttribute('aria-valuemin'),
  title: await sep.getAttribute('title'),
};

// ---- 1. 拖宽 ----
let b = await sep.boundingBox();
await page.mouse.move(b.x + 4, b.y + 300);
await page.mouse.down();
await page.mouse.move(b.x + 120, b.y + 300, { steps: 12 });
out.widthDuring = await navW();
await page.screenshot({ path: 'shot-h2-resize.png' });
await page.mouse.up();
await page.waitForTimeout(200);
out.widthAfter = await navW();
out.storedWidth = await page.evaluate(() => localStorage.getItem('todo.navWidth'));

// ---- 2. 拖到极窄，应被最小宽度兜住 ----
b = await sep.boundingBox();
await page.mouse.move(b.x + 4, b.y + 300);
await page.mouse.down();
await page.mouse.move(20, b.y + 300, { steps: 14 });
await page.mouse.up();
await page.waitForTimeout(200);
out.widthAtMin = await navW();
out.labelTruncated = await page.locator('.nav-sub[data-list-id] .nav-label').first().evaluate((el) => ({
  text: el.textContent,
  clipped: el.scrollWidth > el.clientWidth + 1,
  scrollW: el.scrollWidth,
  clientW: el.clientWidth,
}));
await page.screenshot({ path: 'shot-h3-min.png' });

// ---- 3. 长标题会抬高最小宽度 ----
const minBefore = Number(await sep.getAttribute('aria-valuemin'));
await page.locator('.nav-heading .icon-btn').click(); // 新建分组
await page.waitForTimeout(300);
await page.locator('.prompt-input').fill('一二三四五六七八九十一二三四五六七');
await page.keyboard.press('Enter');
await page.waitForTimeout(600);
out.minBeforeLongTitle = minBefore;
out.minAfterLongTitle = Number(await sep.getAttribute('aria-valuemin'));
out.widthAfterLongTitle = await navW();
await page.screenshot({ path: 'shot-h4-longtitle.png' });

// ---- 4. 刷新后宽度保留 ----
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
out.widthAfterReload = await navW();

// ---- 5. 长按 200ms 就该进入拖拽，并且有浮标/落点线 ----
const rowBox = async (name) =>
  await page.locator('.nav-sub[data-list-id]', { hasText: name }).first().boundingBox();
const a = await rowBox('项目跟进');
const b2 = await rowBox('任务');
await page.mouse.move(a.x + 40, a.y + a.height / 2);
await page.mouse.down();
await page.waitForTimeout(90);
out.pressingAt90ms = await page.locator('.nav-item.pressing').count();
out.draggingAt90ms = await page.locator('.nav-item.dragging').count();
await page.waitForTimeout(140);
out.pressingAt230ms = await page.locator('.nav-item.pressing').count();
out.draggingAt230ms = await page.locator('.nav-item.dragging').count();
out.ghostAt230ms = await page.locator('.drag-ghost').count();
await page.mouse.move(b2.x + 40, b2.y + 6, { steps: 8 });
await page.waitForTimeout(120);
out.dropLine = await page.locator('.nav-sub.drop-before, .nav-sub.drop-after').count();
out.ghostPos = await page.locator('.drag-ghost').evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), text: el.textContent };
});
await page.screenshot({ path: 'shot-h5-dragging.png' });
// 按住久一点再松手：不应误切换到别的视图
await page.waitForTimeout(700);
await page.mouse.up();
await page.waitForTimeout(600);
out.activeViewAfterLongDrag = await page.locator('.nav-item.active .nav-label').innerText();
out.orderAfter = await page.locator('.nav-sub[data-list-id] .nav-label').allInnerTexts();

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
