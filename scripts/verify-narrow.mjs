import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const out = {};
const errors = [];

// ---------- 窄屏 ----------
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.waitForTimeout(1400);

await page.locator('.topbar .nav-toggle').click();
await page.waitForTimeout(450);
await page.locator('.profile-menu.brand .avatar-btn').click();
await page.waitForTimeout(350);
const mb = await page.locator('.menu').boundingBox();
out.narrowMenu = { left: Math.round(mb.x), right: Math.round(mb.x + mb.width), vw: 390 };
await page.screenshot({ path: 'shot-n1-menu.png' });

await page.locator('.menu-item', { hasText: '设置' }).click();
await page.waitForTimeout(450);
out.narrowRows = await page.locator('.settings-row').count();
const sm = await page.locator('.modal').boundingBox();
out.narrowModal = { x: Math.round(sm.x), w: Math.round(sm.width), h: Math.round(sm.height) };
await page.screenshot({ path: 'shot-n2-settings.png' });

// ---------- 宽屏：账户页上传头像 ----------
const wide = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
wide.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await wide.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await wide.waitForTimeout(1500);

await wide.locator('.profile-menu.brand .avatar-btn').click();
await wide.waitForTimeout(300);
await wide.locator('.menu-item', { hasText: '账户' }).click();
await wide.waitForTimeout(450);
out.accountTitle = await wide.locator('.modal-head h2').innerText();
out.pickButtonText = await wide.locator('.profile-actions .btn-primary').innerText();
await wide.setInputFiles('.modal input[type=file]', 'F:/AI work/todo-mvp/.tmp-avatar/big.png');
await wide.waitForTimeout(1400);
out.avatarImg = await wide.locator('.profile-card img.avatar').count();
out.metaAfterUpload = await wide.locator('.profile-meta').innerText();
out.imageNameValue = await wide.locator('.form-row', { hasText: '图片名称' }).locator('input').inputValue();
out.changeBtnText = await wide.locator('.profile-actions .btn-primary').innerText();
await wide.screenshot({ path: 'shot-n3-account-uploaded.png' });

// 昵称改名
const nameInput = wide.locator('.form-row', { hasText: '昵称' }).locator('input');
await nameInput.fill('徐工');
await nameInput.blur();
await wide.waitForTimeout(600);
out.renamed = await wide.locator('.profile-name').innerText();

// 菜单里应显示新昵称
await wide.locator('.modal-head .icon-btn').click();
await wide.waitForTimeout(300);
await wide.locator('.profile-menu.brand .avatar-btn').click();
await wide.waitForTimeout(300);
out.menuName = await wide.locator('.menu-name').innerText();
out.menuAvatarImg = await wide.locator('.menu-head img.avatar').count();
await wide.screenshot({ path: 'shot-n4-menu-avatar.png' });

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
