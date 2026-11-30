import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const out = {};

await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.waitForTimeout(300);

async function addTask(title) {
  const input = page.locator('.quick-add input');
  await input.fill(title);
  await input.press('Enter');
  await page.waitForTimeout(350);
}

async function setDue(title, date) {
  await page.locator('.task-row', { hasText: title }).click();
  await page.waitForTimeout(250);
  const d = page.locator('.detail input[type=date]');
  await d.fill(date);
  await d.dispatchEvent('change');
  await page.waitForTimeout(400);
  await page.locator('.detail-head-right .icon-btn[title="关闭"]').click();
  await page.waitForTimeout(250);
}

await addTask('任务-晚');
await addTask('任务-早');
await addTask('任务-无日期');

await setDue('任务-晚', '2026-12-09');
await setDue('任务-早', '2026-12-02');

// 完成「任务-早」，它应该仍然按 12-02 排在 12-09 前面
await page.locator('.task-row', { hasText: '任务-早' }).locator('.checkbox').click();
await page.waitForTimeout(500);

out.allRows = await page.locator('.task-row').evaluateAll((els) =>
  els.map((e) => ({
    title: e.querySelector('.task-title')?.textContent,
    done: e.classList.contains('done'),
    due: e.querySelector('.chip')?.textContent?.trim(),
  })),
);
out.countBadge = await page
  .locator('.nav-item', { hasText: '所有任务' })
  .locator('.nav-count')
  .innerText()
  .catch(() => '');
out.hint = await page.locator('.main-hint').innerText();
await page.screenshot({ path: 'shot-v1-all.png' });

// 其他视图不受影响
await page.locator('.nav-item', { hasText: '计划中' }).click();
await page.waitForTimeout(350);
out.plannedRows = await page.locator('.task-row .task-title').allInnerTexts();
await page.locator('.nav-item', { hasText: '已完成' }).click();
await page.waitForTimeout(300);
out.completedRows = await page.locator('.task-row .task-title').allInnerTexts();

// 顶栏兜底头像在最左侧
await page.locator('.side-collapse').click();
await page.waitForTimeout(400);
out.topbarAvatarX = await page.locator('.topbar .profile-menu').evaluate((el) =>
  Math.round(el.getBoundingClientRect().x),
);
await page.locator('.topbar .profile-menu .avatar-btn').click();
await page.waitForTimeout(300);
const mb = await page.locator('.menu').boundingBox();
out.menu = { left: Math.round(mb.x), right: Math.round(mb.x + mb.width), vw: 1280 };
await page.screenshot({ path: 'shot-v2-topbar-avatar.png' });

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
