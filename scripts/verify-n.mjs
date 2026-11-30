import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
await page.evaluate(() => indexedDB.deleteDatabase('todo-mvp'));
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(1500);

const out = {};

// 建一条任务并打开详情
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.waitForTimeout(300);
await page.locator('.quick-add input').fill('日期与编辑确认测试');
await page.locator('.quick-add input').press('Enter');
await page.waitForTimeout(500);
await page.locator('.task-row').first().click();
await page.waitForTimeout(400);

// ---- 1. 行内年月日 ----
out.segCount = await page.locator('.date-seg').count();
const ySeg = page.locator('.date-seg.y');
await ySeg.click();
await page.keyboard.type('2027');
await page.waitForTimeout(200);
await page.locator('.date-seg.m').click();
await page.keyboard.type('03');
await page.locator('.date-seg.d').click();
await page.keyboard.type('15');
await page.keyboard.press('Enter');
await page.waitForTimeout(600);
out.segAfterType = await page.locator('.date-seg').evaluateAll((els) => els.map((e) => e.value));
out.storeDate = await page.evaluate(() => {
  const t = JSON.parse(localStorage.getItem('__probe__') || 'null');
  return t;
});
out.dateOkBtn = await page.locator('.date-ok').count();

// ---- 2. ↑↓ 微调 ----
await page.locator('.date-seg.d').click();
await page.keyboard.press('ArrowUp');
await page.waitForTimeout(400);
out.dayAfterArrowUp = await page.locator('.date-seg.d').inputValue();

// ---- 3. 日历下拉 ----
await page.locator('.date-trigger').click();
await page.waitForTimeout(300);
out.popVisible = await page.locator('.dp-pop').isVisible();
out.popTitle = await page.locator('.dp-title').innerText();
out.weekLabels = await page.locator('.dp-week span').allInnerTexts();
out.dayCells = await page.locator('.dp-day').count();
out.selDay = await page.locator('.dp-day.sel').innerText().catch(() => '');
await page.screenshot({ path: 'shot-n1-datepicker.png' });
// 点下一月再选 10 号
await page.locator('.dp-nav').nth(1).click();
await page.waitForTimeout(200);
out.popTitleAfterNext = await page.locator('.dp-title').innerText();
await page.locator('.dp-day:not(.other)', { hasText: /^10$/ }).first().click();
await page.waitForTimeout(500);
out.popClosed = (await page.locator('.dp-pop').count()) === 0;
out.segAfterPick = await page.locator('.date-seg').evaluateAll((els) => els.map((e) => e.value));

// 快捷项「今天」
await page.locator('.date-trigger').click();
await page.waitForTimeout(250);
await page.locator('.dp-quick', { hasText: '今天' }).click();
await page.waitForTimeout(400);
out.segAfterToday = await page.locator('.date-seg').evaluateAll((els) => els.map((e) => e.value));

// ---- 4. 步骤：输入后有确认按钮 ----
out.confirmDisabledBefore = await page.locator('.step-confirm').isDisabled();
await page.locator('.step-add input').fill('第一步：对稿');
await page.waitForTimeout(200);
out.confirmDisabledAfter = await page.locator('.step-confirm').isDisabled();
await page.screenshot({ path: 'shot-n2-stepadd.png' });
await page.locator('.step-confirm').click();
await page.waitForTimeout(600);
out.stepTexts = await page.locator('.step-input').evaluateAll((els) => els.map((e) => e.value));
out.stepDraftCleared = await page.locator('.step-add input').inputValue();
out.stepCount = await page.locator('.steps-count').innerText();

// 编辑步骤文字 → 出现 ✓
await page.locator('.step-input').first().fill('第一步：对稿并定稿');
await page.waitForTimeout(200);
out.stepOkVisible = await page.locator('.step-ok').count();
await page.locator('.step-ok').click();
await page.waitForTimeout(500);
out.stepTextAfterEdit = await page.locator('.step-input').first().inputValue();
out.stepOkAfter = await page.locator('.step-ok').count();

// ---- 5. 标题 / 备注 的确认条 ----
await page.locator('.title-input').fill('日期与编辑确认测试（已改名）');
await page.waitForTimeout(250);
out.titleBarVisible = await page.locator('.notes-bar').count();
out.titleBarText = await page.locator('.notes-bar').first().innerText();
await page.screenshot({ path: 'shot-n3-titlebar.png' });
await page.locator('.notes-bar .btn-primary').first().click();
await page.waitForTimeout(500);
out.titleAfterSave = await page.locator('.title-input').inputValue();
out.titleInList = await page.locator('.task-row .task-title').first().innerText();

await page.locator('.notes-input').fill('备注：先对齐设计稿，再补测试。');
await page.waitForTimeout(250);
out.notesBarVisible = await page.locator('.notes-bar').count();
out.notesPill = await page.locator('.edit-pill').count();
await page.locator('.notes-bar .btn-primary').click();
await page.waitForTimeout(500);
out.notesBarAfterSave = await page.locator('.notes-bar').count();

// ---- 6. 修改记录 ----
await page.locator('.detail-head .icon-btn').first().click();
await page.waitForTimeout(600);
out.historyNotes = await page.locator('.timeline-note').allInnerTexts().catch(() => []);
await page.screenshot({ path: 'shot-n4-history.png' });
await page.locator('.modal-head .icon-btn').click().catch(() => {});
await page.waitForTimeout(300);

// ---- 7. 侧栏双击重命名 ----
await page.locator('.nav-sub', { hasText: '家务采购' }).dblclick();
await page.waitForTimeout(500);
out.renameTitle = await page.locator('.prompt-title').innerText().catch(() => '');
out.renameValue = await page.locator('.prompt-input').inputValue().catch(() => '');
out.renameLabel = await page.locator('.prompt-label').innerText().catch(() => '');
await page.screenshot({ path: 'shot-n5-rename.png' });
await page.locator('.prompt-input').fill('家务与采购');
await page.locator('.prompt-actions .btn-primary').click();
await page.waitForTimeout(700);
out.listsAfterRename = await page.locator('.nav-sub[data-list-id] .nav-label').allInnerTexts();

// 分组双击重命名
await page.locator('.group-title', { hasText: '生活' }).dblclick();
await page.waitForTimeout(400);
out.groupRenameTitle = await page.locator('.prompt-title').innerText().catch(() => '');
await page.locator('.prompt-input').fill('生活家');
await page.locator('.prompt-actions .btn-primary').click();
await page.waitForTimeout(600);
out.groupNames = await page.locator('.group-title > span').allInnerTexts();

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
