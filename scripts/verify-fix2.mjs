import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
const out = {};

// 1) 新建分组
await page.locator('.nav-heading button').click();
await page.waitForTimeout(300);
out.groupDialogTitle = await page.locator('.prompt-title').innerText();
await page.locator('.prompt-input').fill('学习');
await page.keyboard.press('Enter');
await page.waitForTimeout(600);
out.hasXuexiGroup = await page.locator('.group-title', { hasText: '学习' }).count();

// 2) Esc 取消
await page.locator('.nav-item.ghost').click();
await page.waitForTimeout(300);
await page.locator('.prompt-input').fill('不该创建');
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
out.dialogClosedByEsc = (await page.locator('.prompt-card').count()) === 0;
out.noAccidentalList = (await page.locator('.nav-sub', { hasText: '不该创建' }).count()) === 0;

// 3) 底部新建清单（根目录，groupLabel 应提示根目录）
await page.locator('.nav-item.ghost').click();
await page.waitForTimeout(300);
out.rootLabel = await page.locator('.prompt-label').innerText();
await page.locator('.prompt-input').fill('临时收集');
await page.locator('.prompt-actions .btn-primary').click();
await page.waitForTimeout(600);
out.rootListCreated = await page.locator('.nav-sub', { hasText: '临时收集' }).count();

// 4) 空输入时创建按钮禁用
await page.locator('.nav-heading button').click();
await page.waitForTimeout(300);
out.emptyDisabled = await page.locator('.prompt-actions .btn-primary').isDisabled();
await page.keyboard.press('Escape');

// 5) 点击遮罩取消
await page.locator('.nav-heading button').click();
await page.waitForTimeout(300);
await page.mouse.click(60, 60);
await page.waitForTimeout(300);
out.maskCloseWorks = (await page.locator('.prompt-card').count()) === 0;

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
