'use strict';

/** 用示例书房生成文档截图：node scripts/shots.cjs（需先 npm run build:web）。 */

const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-shelf-shots-'));
  const app = await electron.launch({ args: ['.'], cwd: ROOT, env: { ...process.env, FAMILY_SHELF_DATA: dataDir }, timeout: 60000 });
  const page = await app.firstWindow({ timeout: 30000 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.waitForSelector('.welcome, .home-page', { timeout: 20000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, '00-welcome.png') });

  const demo = page.locator('button', { hasText: '载入示例书房' });
  if (await demo.count()) {
    await demo.click();
    await page.waitForSelector('.welcome', { state: 'detached', timeout: 20000 });
    await page.waitForTimeout(800);
    const t = page.locator('.toast button');
    if (await t.count()) await t.first().click();
    await page.waitForTimeout(400);
  }

  const shot = async (name, fullPage = true) => {
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
    console.log('[shot]', name, 'height', await page.evaluate(() => document.documentElement.scrollHeight));
  };
  const nav = async (label) => {
    await page.locator('.nav-item', { hasText: label }).first().click();
    await page.waitForTimeout(800);
  };

  await shot('01-home');
  await nav('藏书'); await shot('02-books');
  await page.locator('.book-card').first().click(); await page.waitForTimeout(900); await shot('03-book-detail');
  await page.locator('.reading-card .btn', { hasText: '记录一次' }).first().click(); await page.waitForTimeout(700); await shot('04-log-modal', false);
  await page.locator('.modal-close').click(); await page.waitForTimeout(300);

  await nav('阅读记录'); await shot('05-reading');
  await nav('阅读笔记'); await shot('06-notes');
  await nav('分析与复盘'); await page.waitForTimeout(1200); await shot('07-analytics');
  await page.locator('.analytics-controls .reader-chips button', { hasText: '小满' }).click();
  await page.locator('.report-head h2').filter({ hasText: '小满的阅读报告' }).waitFor();
  await page.waitForTimeout(600); await shot('07b-analytics-reader');
  await page.locator('.analytics-subtabs button, .subtab-btn', { hasText: '周期复盘' }).first().click(); await page.waitForTimeout(900); await shot('07c-review');
  await page.locator('button', { hasText: '一键生成复盘草稿' }).first().click(); await page.waitForTimeout(600); await shot('07c-review');
  await page.locator('.analytics-subtabs button, .subtab-btn', { hasText: '藏书盘点' }).first().click(); await page.waitForTimeout(900); await shot('07d-collection');
  await nav('计划与书单'); await shot('05b-plans');
  await nav('阅读历程'); await page.locator('.journey-reader-bar button', { hasText: '小满' }).first().click(); await page.waitForTimeout(700); await shot('05c-journey');
  await nav('家庭成员'); await shot('08-readers');
  await nav('设置与数据'); await shot('09-settings');

  await page.locator('.sidebar-add').click(); await page.waitForTimeout(700); await shot('10-add-modal', false);
  await page.locator('.entry-tabs button', { hasText: '搜索图书' }).click(); await page.waitForTimeout(300); await shot('11-search-tab', false);
  await page.locator('.entry-tabs button', { hasText: '手动录入' }).click(); await page.waitForTimeout(300); await shot('12-manual-tab', false);
  await page.locator('.modal-close').click();

  console.log('console errors:', errors);
  await app.close();
  if (errors.length) throw new Error(`截图过程出现页面错误: ${errors.join('; ')}`);
})().catch((err) => { console.error(err); process.exit(1); });
