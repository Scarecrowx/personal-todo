import { chromium } from 'playwright-core';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = browser.contexts()[0];
const page = ctx.pages()[0];
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.waitForTimeout(1500);
const out = {
  url: page.url(),
  title: await page.title(),
  navItems: await page.locator('.nav-item').count(),
  navLabels: await page.locator('.nav-item .nav-label').allInnerTexts(),
  hasQuickAdd: await page.locator('.quick-add input').count(),
  bridge: await page.evaluate(() => !!(window.todoBridge && window.todoBridge.isElectron)),
  bodyText: (await page.locator('body').innerText()).slice(0, 120).replace(/\n/g, ' | '),
};
await page.screenshot({ path: 'shot-pack-app.png' });
await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
