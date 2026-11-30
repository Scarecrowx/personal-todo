import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(600);

const input = page.locator('.quick-add input');
for (const t of ['给王工回复接口文档', '周五 17:00 提交周报']) {
  await input.fill(t);
  await input.press('Enter');
  await page.waitForTimeout(200);
}

// 打开同步面板，填本地 WebDAV 服务
await page.locator('.sync-pill').click();
await page.waitForTimeout(400);
const rows = page.locator('.form-row .input');
await rows.nth(0).fill('http://127.0.0.1:51790/dav');
await rows.nth(1).fill('demo@example.com');
await rows.nth(2).fill('app-password');
await page.locator('.btn', { hasText: '测试连接' }).click();
await page.waitForTimeout(1200);
await page.screenshot({ path: 'shot-dav-test.png' });

await page.locator('.btn', { hasText: '立即同步' }).click();
await page.waitForTimeout(1800);
await page.screenshot({ path: 'shot-dav-sync.png' });

// 修改记录复查
await page.locator('.modal-head .icon-btn').click();
await page.locator('.task-row').first().click();
await page.waitForTimeout(300);
await page.locator('button[title="修改记录"]').click();
await page.waitForTimeout(600);
await page.screenshot({ path: 'shot-history2.png' });

console.log(JSON.stringify({ errors }, null, 2));
await browser.close();
