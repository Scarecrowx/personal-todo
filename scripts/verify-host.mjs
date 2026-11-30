import { chromium } from 'playwright-core';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const contexts = browser.contexts();
const pages = contexts.flatMap((c) => c.pages());
const page = pages.find((p) => p.url().includes('127.0.0.1:5182')) || pages[0];
if (!page) throw new Error('没有找到页面');

const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(String(e)));

await page.waitForTimeout(800);
const info = await page.evaluate(() => ({
  url: location.href,
  bridge: !!window.todoBridge,
  electron: window.todoBridge?.isElectron,
  host: window.todoBridge?.host || '',
  navs: document.querySelectorAll('.nav-item, .nav-row').length,
  title: document.title,
}));
console.log('INFO', JSON.stringify(info));

// 新建一个任务，验证写入与重建
await page.fill('.quick-add input, input.quick-add', '宿主验证任务').catch(async () => {
  await page.click('.quick-add');
  await page.keyboard.type('宿主验证任务');
});
await page.keyboard.press('Enter');
await page.waitForTimeout(600);
const created = await page.evaluate(() => document.body.innerText.includes('宿主验证任务'));
console.log('CREATED', created);

// 打开设置 → 数据备份，确认新按钮
await page.click('.brand, .avatar-btn').catch(() => {});
await page.keyboard.press('Escape').catch(() => {});
const hasBackupBtn = await page.evaluate(() => document.body.innerText.includes('一键备份'));
console.log('BACKUP_BTN', hasBackupBtn);

// 桥接转发：请求一个必错的地址，确认返回的是结构化错误而不是抛异常
const proxy = await page.evaluate(async () => {
  const r = await window.todoBridge.http({ url: 'http://127.0.0.1:1/nope', method: 'GET', headers: {} });
  return { status: r.status, hasError: typeof r.error === 'string' };
});
console.log('PROXY', JSON.stringify(proxy));

console.log('ERRORS', JSON.stringify(errors.slice(0, 5)));
await browser.close();
