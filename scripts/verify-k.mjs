import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1180, height: 760 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.evaluate(() => localStorage.removeItem('todo.navWidth'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const out = {};
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.waitForTimeout(300);
const titles = [
  '买牛奶',
  '把第四季度交付计划的回顾文档写完并同步给全体成员，附上风险清单',
  '回复邮件',
];
for (const t of titles) {
  await page.locator('.quick-add input').fill(t);
  await page.locator('.quick-add input').press('Enter');
  await page.waitForTimeout(300);
}
// 给第二条加星
await page.locator('.task-row').nth(1).locator('.star-btn').click();
await page.waitForTimeout(500);
out.starOn = await page.locator('.star-btn.on').count();

out.geometry = await page.locator('.task-row').evaluateAll((rows) =>
  rows.map((r) => {
    const rb = r.getBoundingClientRect();
    const s = r.querySelector('.star-btn').getBoundingClientRect();
    const t = r.querySelector('.task-title').getBoundingClientRect();
    return {
      rowH: +rb.height.toFixed(1),
      starCenterDelta: +((s.top + s.height / 2) - (rb.top + rb.height / 2)).toFixed(1),
      starRightGap: +(rb.right - s.right).toFixed(1),
      titleH: +t.height.toFixed(1),
    };
  }),
);
await page.screenshot({ path: 'shot-k1-final.png' });

// 侧栏拖到手感阈值：按下→220ms 内就应该起浮标
const b = await page.locator('.nav-sub', { hasText: '任务' }).first().boundingBox();
await page.mouse.move(b.x + 40, b.y + b.height / 2);
await page.mouse.down();
const t0 = Date.now();
await page.waitForFunction(() => !!document.querySelector('.drag-ghost'), null, { timeout: 2000 });
out.activateMs = Date.now() - t0;
await page.mouse.up();
await page.waitForTimeout(400);

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
