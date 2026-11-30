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

// 造几条长短不一的任务
await page.locator('.nav-item', { hasText: '所有任务' }).click();
await page.waitForTimeout(300);
for (const t of ['短任务', '写周报并同步给全员这个稍微长一点的任务标题', '买牛奶']) {
  await page.locator('.quick-add input').fill(t);
  await page.locator('.quick-add input').press('Enter');
  await page.waitForTimeout(350);
}

const metrics = await page.locator('.task-row').evaluateAll((rows) =>
  rows.map((r) => {
    const row = r.getBoundingClientRect();
    const star = r.querySelector('.star-btn');
    const svg = star?.querySelector('svg');
    const sb = star.getBoundingClientRect();
    const vb = svg.getBoundingClientRect();
    const title = r.querySelector('.task-title').getBoundingClientRect();
    return {
      title: r.querySelector('.task-title').textContent,
      rowH: +row.height.toFixed(1),
      starBox: { top: +(sb.top - row.top).toFixed(1), h: +sb.height.toFixed(1), w: +sb.width.toFixed(1) },
      starCenterOffsetFromRow: +((sb.top + sb.height / 2) - (row.top + row.height / 2)).toFixed(1),
      svgBox: { top: +(vb.top - sb.top).toFixed(2), h: +vb.height.toFixed(2), w: +vb.width.toFixed(2) },
      svgOffsetInStar: { x: +((vb.left + vb.width / 2) - (sb.left + sb.width / 2)).toFixed(2), y: +((vb.top + vb.height / 2) - (sb.top + sb.height / 2)).toFixed(2) },
      titleCenterFromRowTop: +((title.top + title.height / 2) - row.top).toFixed(1),
    };
  }),
);
out.metrics = metrics;

out.starCSS = await page.locator('.star-btn').first().evaluate((el) => {
  const s = getComputedStyle(el);
  return { display: s.display, alignItems: s.alignItems, justifyContent: s.justifyContent, padding: s.padding, lineHeight: s.lineHeight, width: s.width, height: s.height };
});
out.rowCSS = await page.locator('.task-row').first().evaluate((el) => {
  const s = getComputedStyle(el);
  return { alignItems: s.alignItems, padding: s.padding };
});

await page.screenshot({ path: 'shot-h1-star.png' });
await page.locator('.task-row').first().click();
await page.waitForTimeout(300);
await page.locator('.task-scroll').click({ position: { x: 5, y: 5 } }).catch(() => {});
await page.waitForTimeout(200);
await page.screenshot({ path: 'shot-h1b-star.png' });

await browser.close();
console.log(JSON.stringify({ out, errors }, null, 2));
