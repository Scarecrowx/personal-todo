import { chromium } from 'playwright-core';

const EXE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

async function main() {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  const errors = [];
  const log = {};

  // ---------- A. 宽屏：分组加号新建清单 + 收起/展开 ----------
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

  await page.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1300);

  // 找到「工作」分组标题上的加号
  const workRow = page.locator('.group-title', { hasText: '工作' });
  await workRow.locator('button').click();
  await page.waitForTimeout(400);
  log.dialogVisible = await page.locator('.prompt-card').isVisible();
  log.dialogTitle = await page.locator('.prompt-title').innerText();
  log.dialogLabel = await page.locator('.prompt-label').innerText();
  await page.screenshot({ path: 'shot-fix-dialog.png' });

  await page.locator('.prompt-input').fill('Q4 交付计划');
  await page.locator('.prompt-colors .color-dot').nth(4).click();
  await page.locator('.prompt-actions .btn-primary').click();
  await page.waitForTimeout(700);
  log.toastText = await page.locator('.toast').first().innerText().catch(() => '(no toast)');
  log.listInWork = await workRow.locator('xpath=following-sibling::button[1]').innerText().catch(() => '(none)');
  log.workListCount = await page.locator('.group-block', { hasText: '工作' }).locator('.nav-sub').count();
  await page.screenshot({ path: 'shot-fix-created.png' });

  // 关闭 toast 干扰
  await page.waitForTimeout(2200);

  // 收起按钮
  await page.locator('.side-collapse').click();
  await page.waitForTimeout(400);
  const box1 = await page.locator('.nav-wrap').boundingBox();
  log.collapsedWidth = box1 ? Math.round(box1.width) : null;
  await page.screenshot({ path: 'shot-fix-collapsed.png' });

  // 用顶栏汉堡展开
  await page.locator('.topbar .nav-toggle').click();
  await page.waitForTimeout(400);
  const box2 = await page.locator('.nav-wrap').boundingBox();
  log.reopenedWidth = box2 ? Math.round(box2.width) : null;

  // 宽屏下切换视图不应收起侧栏
  await page.locator('.nav-item', { hasText: '所有任务' }).first().click();
  await page.waitForTimeout(300);
  const box3 = await page.locator('.nav-wrap').boundingBox();
  log.afterViewSwitchWidth = box3 ? Math.round(box3.width) : null;

  await ctx.close();

  // ---------- B. 窄屏：抽屉 + 点右侧空白关闭 ----------
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page2 = await ctx2.newPage();
  page2.on('pageerror', (e) => errors.push('M PAGEERROR: ' + e.message));
  await page2.goto('http://127.0.0.1:5180', { waitUntil: 'networkidle' });
  await page2.waitForTimeout(1300);

  const navVisible = async () => {
    const b = await page2.locator('.nav-wrap').boundingBox();
    return b ? Math.round(b.x + b.width) : -1; // <=0 表示已移出屏幕
  };
  log.mobileInitialRight = await navVisible();
  await page2.locator('.topbar .nav-toggle').click();
  await page2.waitForTimeout(500);
  log.mobileOpenRight = await navVisible();
  log.backdropVisible = await page2.locator('.nav-backdrop').isVisible();
  await page2.screenshot({ path: 'shot-fix-mobile-open.png' });

  // 点右侧空白
  await page2.mouse.click(340, 500);
  await page2.waitForTimeout(500);
  log.mobileAfterBlankTapRight = await navVisible();
  log.backdropAfterTap = await page2.locator('.nav-backdrop').count();

  // 再开一次，用侧栏 X 关闭
  await page2.locator('.topbar .nav-toggle').click();
  await page2.waitForTimeout(500);
  await page2.locator('.side-collapse').click();
  await page2.waitForTimeout(500);
  log.mobileAfterXRight = await navVisible();

  // 窄屏从分组加号新建，验证弹窗在小屏不溢出
  await page2.locator('.topbar .nav-toggle').click();
  await page2.waitForTimeout(500);
  await page2.locator('.group-title', { hasText: '生活' }).locator('button').click();
  await page2.waitForTimeout(400);
  const dlg = await page2.locator('.prompt-card').boundingBox();
  log.mobileDialogBox = dlg ? { x: Math.round(dlg.x), w: Math.round(dlg.width) } : null;
  await page2.screenshot({ path: 'shot-fix-mobile-dialog.png' });

  await ctx2.close();
  await browser.close();
  console.log(JSON.stringify({ log, errors }, null, 2));
}

main().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});
