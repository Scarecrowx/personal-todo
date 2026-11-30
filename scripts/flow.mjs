import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);

// 先建三条任务
const input = page.locator('.quick-add input');
const titles = ['给王工回复接口文档', '周五 17:00 提交周报', '买牛奶和鸡蛋'];
for (const t of titles) {
  await input.fill(t);
  await input.press('Enter');
  await page.waitForTimeout(250);
}

await page.screenshot({ path: 'shot-list.png' });

// 打开第一条任务详情
await page.locator('.task-row').first().click();
await page.waitForTimeout(500);
await page.locator('.title-input').click();
await page.locator('.step-add input').fill('整理字段口径');
await page.locator('.step-add input').press('Enter');
await page.waitForTimeout(300);
await page.screenshot({ path: 'shot-detail.png' });

// 修改记录
await page.locator('button[title="修改记录"]').click();
await page.waitForTimeout(600);
await page.screenshot({ path: 'shot-history.png' });
await page.locator('.modal-head .icon-btn').click();
await page.waitForTimeout(300);

// 同步面板
await page.locator('.sync-pill').click();
await page.waitForTimeout(500);
await page.screenshot({ path: 'shot-sync.png' });

// 切到局域网页
await page.locator('.tab', { hasText: '局域网' }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: 'shot-lan.png' });

console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
