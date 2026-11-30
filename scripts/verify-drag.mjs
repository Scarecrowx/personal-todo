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
const modalSize = async () => {
  const b = await page.locator('.modal').boundingBox();
  return `${Math.round(b.width)}×${Math.round(b.height)}`;
};

// ---------- 1. 面板尺寸一致 ----------
await page.locator('.profile-menu.brand .avatar-btn').click();
await page.waitForTimeout(250);
await page.locator('.menu-item', { hasText: '账户' }).click();
await page.waitForTimeout(400);
out.sizeAccount = await modalSize();
await page.locator('.modal .tab', { hasText: '设置' }).click();
await page.waitForTimeout(350);
out.sizeSettingsHome = await modalSize();
for (const [label, key] of [
  ['数据同步', 'sizeSync'],
  ['局域网', 'sizeLan'],
  ['数据备份', 'sizeBackup'],
]) {
  await page.locator('.settings-row', { hasText: label }).click();
  await page.waitForTimeout(350);
  out[key] = await modalSize();
  await page.locator('.section-back').click();
  await page.waitForTimeout(250);
}
await page.locator('.modal-head .icon-btn').click();
await page.waitForTimeout(300);

// ---------- 2. 再点头像 = 直接换图 ----------
await page.locator('.profile-menu.brand .avatar-btn').click();
await page.waitForTimeout(250);
out.menuOpen = await page.locator('.menu').count();
const chooser = page.waitForEvent('filechooser', { timeout: 4000 });
await page.locator('.profile-menu.brand .avatar-btn').click();
const fc = await chooser;
out.fileChooserOpened = !!fc;
out.menuClosedAfterPick = (await page.locator('.menu').count()) === 0;
await fc.setFiles('F:/AI work/todo-mvp/.tmp-avatar/big.png');
await page.waitForTimeout(1200);
out.avatarImg = await page.locator('.profile-menu.brand img.avatar').count();
await page.screenshot({ path: 'shot-d1-avatar.png' });

// ---------- 3. 长按拖动清单排序 ----------
const rowBox = async (name) => await page.locator('.nav-sub', { hasText: name }).boundingBox();
const order = async () =>
  await page.locator('.nav-sub[data-list-id]').evaluateAll((els) =>
    els.map((e) => e.querySelector('.nav-label')?.textContent),
  );
out.orderBefore = await order();

const a = await rowBox('项目跟进');
const b = await rowBox('任务');
await page.mouse.move(a.x + 40, a.y + a.height / 2);
await page.mouse.down();
await page.waitForTimeout(480);
await page.mouse.move(b.x + 40, b.y + 6, { steps: 8 });
await page.waitForTimeout(150);
out.dropLineVisible = await page.locator('.nav-sub.drop-before, .nav-sub.drop-after').count();
await page.screenshot({ path: 'shot-d2-dragging.png' });
await page.mouse.up();
await page.waitForTimeout(700);
out.orderAfter = await order();

// 刷新后顺序应保留（sortKey 已写入操作日志）
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
out.orderAfterReload = await order();

// ---------- 4. 跨分组拖拽：根目录的「任务」拖进「生活」 ----------
const from = await rowBox('任务');
const lifeBlock = page.locator('[data-group-block]', { hasText: '生活' });
const workLists = await lifeBlock.locator('.list-zone').boundingBox();
await page.mouse.move(from.x + 40, from.y + from.height / 2);
await page.mouse.down();
await page.waitForTimeout(480);
await page.mouse.move(workLists.x + 40, workLists.y + workLists.height - 2, { steps: 10 });
await page.waitForTimeout(150);
await page.mouse.up();
await page.waitForTimeout(800);

const groupsOf = async () =>
  await page.locator('[data-group-block]').evaluateAll((blocks) =>
    blocks.map((b) => ({
      group: b.querySelector('.group-title span')?.textContent,
      lists: Array.from(b.querySelectorAll('[data-list-id] .nav-label')).map((n) => n.textContent),
    })),
  );
out.groupsAfterCross = await groupsOf();
out.rootLeft = await page.locator('[data-group-id="__root__"] [data-list-id] .nav-label').allInnerTexts();
await page.screenshot({ path: 'shot-d3-crossgroup.png' });

// 刷新再确认
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);
out.groupsAfterReload = await groupsOf();

// ---------- 5. 任务拖到清单 ----------
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.waitForTimeout(400);
await page.locator('.quick-add input').fill('拖拽测试任务');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(600);
out.rowsBeforeDrag = await page.locator('.task-row').count();
const moved = await page.evaluate(async () => {
  const row = document.querySelector('.task-row');
  const target = Array.from(document.querySelectorAll('[data-list-id]')).find(
    (el) => el.querySelector('.nav-label')?.textContent === '家务采购',
  );
  if (!row || !target) return 'missing';
  const dt = new DataTransfer();
  row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
  target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  row.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  return 'ok';
});
out.taskDrag = moved;
await page.waitForTimeout(700);
out.toastAfterTaskDrag = await page.locator('.toast').first().innerText().catch(() => '');
await page.locator('.nav-sub', { hasText: '家务采购' }).click();
await page.waitForTimeout(400);
out.houseListTitles = await page.locator('.task-row .task-title').allInnerTexts();
await page.screenshot({ path: 'shot-d4-task-moved.png' });

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
