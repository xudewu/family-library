'use strict';

/**
 * v1.3.1 端到端验收：多维精细分类、自定义分类与自定义字段、及时自动备份与数据安全。
 * 同时生成 v13/ 目录下的界面截图供视觉走查。
 */

const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots', 'v13');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-v13-e2e-'));
let passed = 0;

function step(name) {
  passed += 1;
  console.log(`[v13 PASS ${String(passed).padStart(2, '0')}] ${name}`);
}

async function shot(page, name, fullPage = true) {
  await page.waitForTimeout(600);
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
  console.log(`    [shot] ${name}`);
}

async function dismissToast(page) {
  const btn = page.locator('.toast button');
  if (await btn.count()) { try { await btn.first().click({ timeout: 700 }); } catch { /* ignore */ } }
}

async function waitModalGone(page) {
  await page.locator('.modal-overlay').waitFor({ state: 'detached', timeout: 12000 });
}

async function nav(page, label) {
  await page.locator('.nav-item', { hasText: label }).first().click();
  await page.waitForTimeout(650);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const app = await electron.launch({
    args: ['.'], cwd: ROOT,
    env: { ...process.env, FAMILY_SHELF_DATA: dataDir, FAMILY_SHELF_HIDE_WINDOW: '1', FAMILY_SHELF_NO_UPDATE_CHECK: '1' },
    timeout: 60000,
  });
  const page = await app.firstWindow({ timeout: 30000 });
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(`console.error: ${m.text()}`); console.error('[console.error]', m.text(), JSON.stringify(m.location())); } });
  page.on('pageerror', (e) => { errors.push(`pageerror: ${e.message}`); console.error('[pageerror]', e.stack || e.message); });

  try {
    await page.waitForSelector('.welcome', { timeout: 20000 });
    await page.locator('button', { hasText: '载入示例书房' }).click();
    await page.locator('.welcome').waitFor({ state: 'detached', timeout: 25000 });
    await page.waitForTimeout(1000);
    await dismissToast(page);

    // 1. 设置页：分类与自定义字段管理
    await nav(page, '设置');
    await page.locator('button', { hasText: '配置分类与字段' }).click();
    await page.locator('.taxonomy-tabs').waitFor();
    await page.locator('.taxonomy-form input.input').first().fill('亲子共读');
    await page.locator('button', { hasText: '添加分类' }).click();
    await page.locator('.taxonomy-item', { hasText: '亲子共读' }).waitFor();

    await page.locator('.taxonomy-tabs button', { hasText: '自定义字段' }).click();
    const fieldInputs = page.locator('.taxonomy-form input.input');
    await fieldInputs.nth(0).fill('藏书编号');
    await fieldInputs.nth(1).fill('藏书编号');
    await page.locator('button', { hasText: '添加字段' }).click();
    await page.locator('.taxonomy-item', { hasText: '藏书编号' }).waitFor();

    await fieldInputs.nth(0).fill('阅读场景');
    await fieldInputs.nth(1).fill('阅读场景');
    await page.locator('.taxonomy-form select').selectOption('select');
    await page.locator('.taxonomy-form input.input').nth(2).fill('睡前, 通勤, 周末');
    await page.locator('button', { hasText: '添加字段' }).click();
    await page.locator('.taxonomy-item', { hasText: '阅读场景' }).waitFor();

    await page.locator('.taxonomy-tabs button', { hasText: '系统词表' }).click();
    const vocabText = await page.locator('.vocab-pane').innerText();
    assert.match(vocabText, /中国当代小说/);
    assert.match(vocabText, /魔幻现实主义/);
    assert.match(vocabText, /6–9 岁/);
    await shot(page, '01-taxonomy-manager');
    await page.locator('.modal-close').click();
    await waitModalGone(page);
    step('分类体系：系统词表 + 自定义分类 + 文本/下拉自定义字段可创建与查看');

    // 2. 编辑图书：多维分类、风格、适龄分档、自定义分类与字段
    await nav(page, '藏书');
    await page.locator('.book-card').first().click();
    await page.locator('.detail-hero').waitFor();
    await page.locator('button', { hasText: '编辑图书' }).click();
    await page.locator('#book-form').waitFor();
    const categoryInput = page.locator('#book-form .form-grid input[list="category-list"]');
    const genreInput = page.locator('#book-form .form-grid input[list="genre-list"]');
    await categoryInput.fill('中国当代小说');
    await genreInput.fill('写实主义');
    await page.locator('.age-band-chips button', { hasText: '6–9' }).click();
    await page.locator('.taxonomy-chip', { hasText: '亲子共读' }).click();
    const catField = page.locator('.custom-fields-box .field').filter({ hasText: '藏书编号' });
    await catField.locator('input').fill('FL-001');
    const sceneField = page.locator('.custom-fields-box .field').filter({ hasText: '阅读场景' });
    await sceneField.locator('select').selectOption('睡前');
    await shot(page, '02-book-form-taxonomy');
    await page.locator('button', { hasText: '保存修改' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(500);
    const badges = await page.locator('.detail-badges').innerText();
    assert.match(badges, /中国当代小说/);
    assert.match(badges, /写实主义/);
    assert.match(badges, /亲子共读/);
    const detailText = await page.locator('.detail-hero .detail-main').innerText();
    assert.match(detailText, /FL-001/);
    await shot(page, '03-book-detail');
    step('图书档案：细分类、风格、适龄分档、自定义分类与自定义字段保存并展示');

    // 3. 藏书页多维筛选
    await nav(page, '藏书');
    await page.locator('select[aria-label="按风格体裁筛选"]').selectOption('写实主义');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.book-card').count(), 1);
    await page.locator('select[aria-label="按自定义分类筛选"]').selectOption({ label: '亲子共读' });
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.book-card').count(), 1);
    await page.locator('select[aria-label="按自定义字段筛选"]').selectOption('阅读场景');
    await page.locator('.custom-field-filter input').fill('睡前');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.book-card').count(), 1);
    await shot(page, '04-books-multifilter');
    step('藏书筛选：风格、自定义分类、自定义字段值组合筛选准确');

    // 4. 设置页：及时自动备份与保护快照
    await nav(page, '设置');
    await page.locator('.backup-controls').waitFor();
    const backupText = await page.locator('.backup-list').innerText();
    assert.match(backupText, /自动备份/);
    await page.locator('button', { hasText: '立即备份' }).click();
    await page.waitForTimeout(700);
    await page.locator('button', { hasText: '暂停' }).click();
    await page.waitForTimeout(400);
    assert.match(await page.locator('.backup-toggle-row').innerText(), /自动备份已暂停/);
    await page.locator('.backup-toggle-row button', { hasText: '开启' }).click();
    await page.waitForTimeout(400);
    assert.match(await page.locator('.backup-toggle-row').innerText(), /自动备份已开启/);
    await shot(page, '05-backup-panel');
    step('数据安全：自动备份记录、手动立即备份、开关切换均可用');

    // 5. 删除图书前生成保护快照并可从快照恢复
    await nav(page, '藏书');
    const firstTitle = await page.locator('.book-card-title').first().innerText();
    await page.locator('.book-card').first().click();
    await page.locator('button', { hasText: '删除' }).first().click();
    await page.locator('.confirm-modal, .modal-overlay').last().waitFor();
    await page.locator('.modal-foot button', { hasText: /删除|确认/ }).last().click();
    await page.waitForTimeout(900);

    await nav(page, '设置');
    await page.locator('.backup-list').waitFor();
    const beforeRows = page.locator('.backup-list .taxonomy-item').filter({ hasText: '保护快照' });
    await page.waitForTimeout(500);
    assert.ok(await beforeRows.count() >= 1, '删除前应生成保护快照');
    await beforeRows.first().locator('button', { hasText: '恢复' }).click();
    await page.locator('.modal-foot button', { hasText: '确认恢复' }).click();
    await page.waitForTimeout(1000);
    await dismissToast(page);
    await nav(page, '藏书');
    const titles = await page.locator('.book-card-title').allInnerTexts();
    assert.ok(titles.includes(firstTitle), '应从保护快照恢复被删除的书');
    await shot(page, '06-restored-from-snapshot');
    step('误删恢复：高危删除前自动生成保护快照，一键恢复找回原书');

    assert.deepEqual(errors, [], `页面存在错误：${errors.join(' | ')}`);
    console.log(`\nv1.3.1 全部 ${passed} 组端到端验收通过！截图目录：${OUT}`);
  } finally {
    await app.close();
  }
})().catch((err) => {
  console.error('v13 E2E FAILED:', err);
  process.exitCode = 1;
});
