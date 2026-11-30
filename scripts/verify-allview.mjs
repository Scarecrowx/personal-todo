import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE: ' + m.text());
});
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const out = {};

// ---------- 1. 所有任务：已完成 + 未完成 ----------
// 在默认清单里加三条：一条已完成、两条未完成
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.waitForTimeout(300);

async function addTask(title) {
  const input = page.locator('.quick-add input');
  await input.fill(title);
  await input.press('Enter');
  await page.waitForTimeout(400);
}
await addTask('未完成-B');
await addTask('未完成-A');
await addTask('已完成-C');

// 完成第三条（列表里按标题定位）
await page
  .locator('.task-row', { hasText: '已完成-C' })
  .locator('.checkbox')
  .click();
await page.waitForTimeout(600);

out.allRows = await page.locator('.task-row').evaluateAll((els) =>
  els.map((e) => ({
    title: e.querySelector('.task-title')?.textContent,
    done: e.classList.contains('done'),
  })),
);

// 左侧计数应为全部任务数（含已完成）
out.allCountBadge = await page
  .locator('.nav-item', { hasText: '所有任务' })
  .locator('.nav-count')
  .innerText()
  .catch(() => '');
out.mainHint = await page.locator('.main-hint').innerText();

// 其他视图行为：已完成视图只显示已完成；我的一天不显示已完成
await page.locator('.nav-item', { hasText: '已完成' }).click();
await page.waitForTimeout(300);
out.completedViewRows = await page.locator('.task-row .task-title').allInnerTexts();

await page.locator('.nav-item', { hasText: '我的一天' }).click();
await page.waitForTimeout(300);
out.myDayRows = await page.locator('.task-row .task-title').allInnerTexts();

await page.screenshot({ path: 'shot-r1-all.png' });

// ---------- 2. 左上角头像 ----------
await page.locator('.profile-menu.brand .avatar-btn').click();
await page.waitForTimeout(300);
out.menuItems = await page.locator('.menu .menu-item').allInnerTexts();
const mb = await page.locator('.menu').boundingBox();
out.menuBox = { left: Math.round(mb.x), top: Math.round(mb.y), width: Math.round(mb.width) };
await page.screenshot({ path: 'shot-r2-menu.png' });

// 账户
await page.locator('.menu-item', { hasText: '账户' }).click();
await page.waitForTimeout(500);
out.accountTitle = await page.locator('.modal-head h2').innerText();
out.accountTabs = await page.locator('.modal .tabs .tab').allInnerTexts();
out.hasAvatarPick = await page.locator('.modal', { hasText: '更换头像图片' }).count();
out.hasNameInput = await page.locator('.modal .form-row', { hasText: '昵称' }).locator('input').count();
out.hasImageName = await page.locator('.modal .form-row', { hasText: '图片名称' }).locator('input').count();
await page.screenshot({ path: 'shot-r3-account.png' });
await page.locator('.modal-head .icon-btn').click();
await page.waitForTimeout(300);

// 设置首页
await page.locator('.profile-menu.brand .avatar-btn').click();
await page.waitForTimeout(250);
await page.locator('.menu-item', { hasText: '设置' }).click();
await page.waitForTimeout(450);
out.settingsTitle = await page.locator('.modal-head h2').innerText();
out.settingsRows = await page.locator('.settings-row').allInnerTexts();
out.settingsStatuses = await page.locator('.settings-status').allInnerTexts();
await page.screenshot({ path: 'shot-r4-settings.png' });

// 数据同步
await page.locator('.settings-row', { hasText: '数据同步' }).click();
await page.waitForTimeout(400);
out.syncSectionName = await page.locator('.section-name').innerText();
out.syncInnerTabs = await page.locator('.tabs-inner .tab').allInnerTexts();
await page.screenshot({ path: 'shot-r5-sync.png' });

// 返回 → 局域网
await page.locator('.section-back').click();
await page.waitForTimeout(300);
await page.locator('.settings-row', { hasText: '局域网' }).click();
await page.waitForTimeout(500);
out.lanSectionName = await page.locator('.section-name').innerText();
out.lanRoleCards = await page.locator('.role-card').count();
out.lanHasTabs = await page.locator('.tabs-inner').count();
await page.screenshot({ path: 'shot-r6-lan.png' });

// 数据备份
await page.locator('.section-back').click();
await page.waitForTimeout(300);
await page.locator('.settings-row', { hasText: '数据备份' }).click();
await page.waitForTimeout(400);
out.backupHasExport = await page.locator('.btn', { hasText: '导出全部数据' }).count();
await page.screenshot({ path: 'shot-r7-backup.png' });
await page.locator('.modal-head .icon-btn').click();
await page.waitForTimeout(300);

// ---------- 3. 底部同步不再是入口 ----------
out.syncStatusClickable = await page.locator('.sidebar-foot .sync-status').evaluate((el) => el.tagName);
await page.locator('.sidebar-foot .sync-status').click();
await page.waitForTimeout(300);
out.modalOpenedByStatus = await page.locator('.modal').count();

// ---------- 4. 侧栏收起后顶栏仍有头像 ----------
await page.locator('.side-collapse').click();
await page.waitForTimeout(400);
out.topbarAvatar = await page.locator('.topbar .profile-menu .avatar-btn').count();
await page.locator('.topbar .profile-menu .avatar-btn').click();
await page.waitForTimeout(300);
const tb = await page.locator('.menu').boundingBox();
out.topbarMenuBox = { right: Math.round(tb.x + tb.width), viewport: 1280 };
await page.screenshot({ path: 'shot-r8-collapsed.png' });

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
