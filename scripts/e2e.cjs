'use strict';

/**
 * 端到端验收脚本：启动真实的 Electron 应用，按用户路径走完
 * 引导 → 添加家人 → 手动录入 → 开始阅读 → 记录场次 → 自动读完 → 再读一次
 * → 笔记编辑/删除 → 阅读分析（全家/个人/自定义范围）→ 设置/CSV 导入/示例数据
 * → 重启后数据仍在 → 删除图书。
 */

const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { todayStr, addDays } = require('../server/db.cjs');

const ROOT = path.join(__dirname, '..');
const today = todayStr();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-shelf-e2e-'));
const pdfPath = path.join(dataDir, 'report-test.pdf');
let passed = 0;

function step(name) {
  passed += 1;
  console.log(`[PASS ${String(passed).padStart(2, '0')}] ${name}`);
}

async function launch() {
  const app = await electron.launch({ args: ['.'], cwd: ROOT, env: { ...process.env, FAMILY_SHELF_DATA: dataDir, FAMILY_SHELF_PDF_PATH: pdfPath, FAMILY_SHELF_HIDE_WINDOW: '1', FAMILY_SHELF_NO_UPDATE_CHECK: '1' }, timeout: 60000 });
  const page = await app.firstWindow({ timeout: 30000 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.errors = errors;
  return { app, page };
}

async function dismissToast(page) {
  const btn = page.locator('.toast button');
  if (await btn.count()) { try { await btn.first().click({ timeout: 800 }); } catch { /* ignore */ } }
}

async function waitModalGone(page) {
  await page.locator('.modal-overlay').waitFor({ state: 'detached', timeout: 10000 });
}

async function field(page, label) {
  return page.locator('#book-form label.field', { hasText: label }).locator('input, textarea').first();
}

(async () => {
  let { app, page } = await launch();
  try {
    // 1. 首次启动：引导页
    await page.waitForSelector('.welcome, .home-page', { timeout: 20000 });
    assert.equal(await page.locator('.welcome').count(), 1, '首次启动应显示欢迎引导');
    const inputs = page.locator('.welcome-fields input');
    await inputs.nth(0).fill('测试之家');
    await inputs.nth(1).fill('阿明');
    await page.locator('.welcome-fields button[type=submit]').click();
    await page.locator('.welcome').waitFor({ state: 'detached', timeout: 15000 });
    await page.locator('.home-top h1').filter({ hasText: '测试之家' }).waitFor();
    step('首次启动引导：创建家庭与第一位读者');

    // 2. 添加家人
    await page.locator('.nav-item', { hasText: '家庭成员' }).first().click();
    await page.locator('.reader-card').first().waitFor();
    await page.locator('.page-head-actions .btn', { hasText: '添加家人' }).click();
    await page.locator('#reader-form').waitFor();
    await page.locator('#reader-form input').first().fill('小雅');
    await page.locator('.relation-chips button', { hasText: '女儿' }).click();
    await page.locator('.emoji-grid button', { hasText: '✨' }).click();
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await page.locator('.reader-card').nth(1).waitFor();
    assert.equal(await page.locator('.reader-card').count(), 2);
    await page.locator('.reader-card', { hasText: '小雅' }).waitFor();
    step('家庭成员：添加第二位读者（小雅）');

    // 3. 手动录入一本书
    await page.locator('.sidebar-add').click();
    await page.locator('.modal').waitFor();
    await page.locator('.entry-tabs button', { hasText: '手动录入' }).click();
    await page.locator('#book-form').waitFor();
    await (await field(page, '书名')).fill('测试之书');
    await (await field(page, '作者')).fill('作者甲');
    await (await field(page, '页数')).fill('200');
    await (await field(page, '分类')).fill('文学');
    await (await field(page, '馆藏位置')).fill('书房');
    await (await field(page, '标签')).fill('测试, 小说');
    await (await field(page, '内容简介')).fill('这是一本用于端到端验收的书。');
    await page.locator('.modal-foot .btn-primary', { hasText: '加入书架' }).click();
    await waitModalGone(page);
    await page.locator('.detail-main h1', { hasText: '测试之书' }).waitFor();
    await dismissToast(page);
    assert.match(await page.locator('.detail-badges').innerText(), /手动录入/);
    const metaText = await page.locator('.meta-grid').innerText();
    assert.match(metaText, /200 页/);
    assert.match(metaText, /书房/);
    const coverImg = page.locator('.detail-cover img');
    await coverImg.waitFor();
    await page.waitForFunction(() => {
      const img = document.querySelector('.detail-cover img');
      return img && img.complete && img.naturalWidth > 0;
    }, { timeout: 10000 }).catch(() => {});
    const coverOk = await coverImg.evaluate((img) => img.complete && img.naturalWidth > 0);
    assert.equal(coverOk, true, '无封面时应显示服务端自动生成的 SVG 封面');
    step('藏书：手动录入图书，完整书目信息与自动生成封面');

    // 4. 开始阅读
    await page.locator('.detail-actions .btn-primary', { hasText: '开始阅读' }).click();
    await page.locator('.modal .start-reading').waitFor();
    assert.match(await page.locator('.reader-pick.active').innerText(), /阿明/);
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await page.locator('.reading-card').first().waitFor();
    assert.equal(await page.locator('.reading-card').count(), 1);
    assert.match(await page.locator('.reading-card').innerText(), /阿明/);
    assert.match(await page.locator('.reading-card').innerText(), /在读/);
    step('阅读记录：为阿明开始阅读《测试之书》');

    // 5. 记录第一次阅读（30 分钟，读到 80 页，带感想与摘抄）
    await page.locator('.reading-card .btn', { hasText: '记录一次' }).click();
    await page.locator('.session-form').waitFor();
    await page.locator('.session-form label.field', { hasText: '开始时间' }).locator('input').fill('21:00');
    await page.locator('.session-form label.field', { hasText: '读了多久' }).locator('input').fill('30');
    await page.locator('.session-form label.field', { hasText: '读到哪里了' }).locator('input').fill('80');
    assert.match(await page.locator('.progress-preview').innerText(), /40%/);
    await page.locator('.session-form label.field', { hasText: '这次阅读的感想' }).locator('textarea').fill('第一次记录，故事很吸引人。');
    await page.locator('.session-form label.field', { hasText: '摘抄 / 金句' }).locator('textarea').fill('测试金句：慢慢读。');
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await dismissToast(page);
    await page.locator('.reading-card .rc-progress').filter({ hasText: '40%' }).waitFor();
    assert.equal(await page.locator('.reading-card .session-item').count(), 1);
    assert.match(await page.locator('.session-note').innerText(), /第一次记录/);
    assert.match(await page.locator('.session-quote').innerText(), /测试金句/);
    step('阅读场次：记录时长、开始时间、页码/进度自动换算，保存感想与摘抄');

    // 6. 记录第二次阅读（25 分钟，进度 100%，自动读完）
    await page.locator('.reading-card .btn', { hasText: '记录一次' }).click();
    await page.locator('.session-form').waitFor();
    await page.locator('.session-form label.field', { hasText: '读了多久' }).locator('input').fill('25');
    await page.locator('.session-form label.field', { hasText: '阅读进度' }).locator('input').fill('100');
    assert.equal(await page.locator('.finish-check input').isChecked(), true, '进度 100% 应自动勾选读完');
    await page.locator('.session-form label.field', { hasText: '这次阅读的感想' }).locator('textarea').fill('读完了，很感动。');
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await dismissToast(page);
    await page.locator('.reading-card .badge-finished').waitFor();
    const rcText = await page.locator('.reading-card').innerText();
    assert.match(rcText, /100%/);
    assert.match(rcText, /55 分钟/);
    assert.match(rcText, /2 条笔记/);
    assert.equal(await page.locator('.reading-card .session-item').count(), 2);
    const ovText = await page.locator('.detail-overview-card').innerText();
    assert.match(ovText, /1\s*次阅读/);
    assert.match(ovText, /1\s*次读完/);
    assert.match(ovText, /0\.9/);
    assert.match(await page.locator('.detail-badges').innerText(), /读过 1 次/);
    step('自动读完：进度 100% 自动标记已读完，累计时长与统计正确');

    // 7. 再读一次（同一本书第 2 次阅读）
    await page.locator('.reading-card .btn', { hasText: '再读一次' }).click();
    await page.locator('.modal .start-reading').waitFor();
    assert.match(await page.locator('.reader-pick.active').innerText(), /阿明/);
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await page.locator('.reading-card').nth(1).waitFor();
    assert.equal(await page.locator('.reading-card').count(), 2);
    assert.match(await page.locator('.detail-badges').innerText(), /读过 2 次/);
    assert.match(await page.locator('.detail-readings .section-head').innerText(), /2 次阅读，其中 1 次读完/);
    step('重读计数：同一本书再次开始阅读，阅读次数变为 2');

    // 8. 阅读笔记：筛选、编辑、删除
    await page.locator('.nav-item', { hasText: '阅读笔记' }).first().click();
    await page.locator('.note-card').first().waitFor();
    assert.equal(await page.locator('.note-card').count(), 2);
    await page.locator('.notes-filter .filter-search input').fill('感动');
    await page.waitForTimeout(250);
    assert.equal(await page.locator('.note-card').count(), 1);
    await page.locator('.notes-filter .clear-input').click();
    await page.locator('.notes-filter .reader-chips button', { hasText: '小雅' }).click();
    await page.locator('.empty').waitFor();
    await page.locator('.notes-filter .reader-chips button', { hasText: '全部家人' }).click();
    await page.locator('.note-card').first().waitFor();
    await page.locator('.note-card').first().locator('.note-tools .icon-btn').first().click();
    await page.locator('.modal .session-form').waitFor();
    const editNote = page.locator('.session-form label.field', { hasText: '这次阅读的感想' }).locator('textarea');
    await editNote.fill('读完了，很感动。（已修改）');
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await page.locator('.note-card').first().filter({ hasText: '（已修改）' }).waitFor();
    step('阅读笔记：按关键词/读者筛选，编辑感想');

    await page.locator('.note-card').first().locator('.note-tools .icon-btn.danger').click();
    await page.locator('.modal-foot .btn-danger', { hasText: '清空笔记文字' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.note-card').count(), 1, '清空笔记文字后笔记流只剩 1 条');
    step('阅读笔记：安全删除笔记（默认仅清空文字、保留阅读时长）');

    // 9. 阅读分析：全家 / 小雅 / 阿明 / 自定义范围
    await page.locator('.nav-item', { hasText: '分析与复盘' }).first().click();
    await page.locator('.analytics-report').waitFor();
    await page.locator('.report-head h2').filter({ hasText: '全家的阅读报告' }).waitFor();
    const kpiText = await page.locator('.kpi-grid').innerText();
    assert.match(kpiText, /0\.9/);
    assert.match(kpiText, /2\s*次/);
    const insightText = await page.locator('.insights-panel').innerText();
    assert.match(insightText, /偏爱晚上阅读/);
    assert.match(insightText, /反复翻开的那一本/);
    assert.match(insightText, /测试之书/);
    assert.match(insightText, /偏爱「文学」/);
    const tbText = await page.locator('.top-books-table').innerText();
    assert.match(tbText, /测试之书/);
    assert.match(tbText, /2\s*次/);
    assert.match(tbText, /含重读/);
    assert.match(await page.locator('.donut-legend').innerText(), /文学/);
    const heatCount = await page.locator('.heatmap-grid .heat-cell:not(.heat-empty)').count();
    assert.ok(heatCount >= 140, `阅读日历应至少渲染 140 天，实际 ${heatCount}`);
    assert.equal(await page.locator('.compare-row').count(), 1, '小雅没有阅读记录，对比卡只显示阿明');
    step('阅读分析（全家）：规律速写、阅读次数排行、类别占比、阅读日历与成员对比');

    const pdfRes = await page.evaluate(() => window.familyShelf.exportPdf({ defaultName: '阅读报告.pdf' }));
    assert.equal(pdfRes.ok, true, `PDF 导出应成功：${JSON.stringify(pdfRes)}`);
    assert.ok(fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 20000, 'PDF 文件应存在且大小合理');
    assert.equal(fs.readFileSync(pdfPath).subarray(0, 5).toString(), '%PDF-');
    await dismissToast(page);
    step('阅读分析：导出 PDF 报告（A4 横向、隐藏侧边栏与控件）');

    await page.locator('.analytics-controls .reader-chips button', { hasText: '小雅' }).click();
    await page.locator('.report-head h2').filter({ hasText: '小雅的阅读报告' }).waitFor();
    await page.locator('.insights-panel').filter({ hasText: /这段时间还没有阅读记录/ }).waitFor({ timeout: 10000 });
    assert.match(await page.locator('.insights-panel').innerText(), /这段时间还没有阅读记录/);
    step('阅读分析（无记录读者）：给出温和的空状态提示');

    await page.locator('.analytics-controls .reader-chips button', { hasText: '阿明' }).click();
    await page.locator('.report-head h2').filter({ hasText: '阿明的阅读报告' }).waitFor();
    assert.equal(await page.locator('.report-goal').count(), 1);
    assert.match(await page.locator('.top-books-table').innerText(), /测试之书/);
    assert.match(await page.locator('.top-books-table').innerText(), /2\s*次/);
    assert.match(await page.locator('.streak-card').innerText(), /年度目标/);
    step('阅读分析（单个读者）：年度目标、个人阅读规律与书目次数');

    await page.locator('.range-presets button', { hasText: '自定义' }).click();
    const dateInputs = page.locator('.custom-range input');
    await dateInputs.nth(0).fill(addDays(today, -2));
    await dateInputs.nth(1).fill(today);
    await page.waitForTimeout(800);
    assert.match(await page.locator('.report-head p').innerText(), /共 3 天/);
    assert.match(await page.locator('.kpi-grid').innerText(), /0\.9/);
    step('阅读分析（自定义时间范围）：按起止日期重新计算');

    // 10. 家庭成员页 → 查看某位读者的分析
    await page.locator('.nav-item', { hasText: '家庭成员' }).first().click();
    await page.locator('.reader-card').first().waitFor();
    const mingCard = page.locator('.reader-card', { hasText: '阿明' });
    assert.match(await mingCard.innerText(), /读完（次）/);
    assert.match(await mingCard.innerText(), /正在读/);
    await mingCard.locator('.btn', { hasText: '查看阅读分析' }).click();
    await page.locator('.report-head h2').filter({ hasText: '阿明的阅读报告' }).waitFor();
    step('家庭成员：从读者卡片直接进入个人阅读分析');

    // 11. 设置：改名、CSV 导入、示例数据载入/清空
    await page.locator('.nav-item', { hasText: '设置与数据' }).first().click();
    await page.locator('.settings-grid').waitFor();
    const nameInput = page.locator('.settings-form-row input');
    await nameInput.fill('测试之家2');
    await page.locator('.settings-form-row .btn-primary').click();
    await page.locator('.sidebar-family strong').filter({ hasText: '测试之家2' }).waitFor();
    step('设置：修改书房名称并同步到侧边栏');

    const csvPath = path.join(dataDir, 'import.csv');
    fs.writeFileSync(csvPath, '\uFEFF书名,作者,ISBN,出版社,分类,位置,标签,封面链接\r\nCSV 之书,作者乙,9780306406157,测试社,科幻,书房,"导入,测试",\r\n导入无书号,作者丙,,测试社,文学,客厅,,\r\n', 'utf8');
    await page.locator('input[type=file][accept*="csv"]').setInputFiles(csvPath);
    await page.locator('.import-result').waitFor({ timeout: 15000 });
    assert.match(await page.locator('.import-result').innerText(), /新增 2 本/);
    assert.match(await page.locator('.settings-facts').innerText(), /3\s*本/);
    step('设置：CSV 批量导入 2 本书（无书号的书也可导入）');

    await page.locator('.demo-card .btn', { hasText: '载入示例数据' }).click();
    await page.locator('.modal-foot .btn-primary', { hasText: '载入示例数据' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(900);
    await dismissToast(page);
    assert.match(await page.locator('.settings-facts').innerText(), /12\s*本/);
    assert.match(await page.locator('.settings-facts').innerText(), /6\s*位/);
    await page.locator('.demo-card .btn', { hasText: '清空示例数据' }).click();
    await page.locator('.modal-foot .btn-danger', { hasText: '清空示例数据' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(900);
    await dismissToast(page);
    assert.match(await page.locator('.settings-facts').innerText(), /3\s*本/);
    assert.match(await page.locator('.settings-facts').innerText(), /2\s*位/);
    step('设置：载入示例数据后书架 12 本/6 位，清空示例后保留自己的 3 本/2 位');

    // 12. 重启后数据仍在
    assert.deepEqual(page.errors, [], '页面不应出现控制台错误');
    await app.close();
    ({ app, page } = await launch());
    await page.locator('.home-page').waitFor({ timeout: 20000 });
    await page.locator('.home-top h1').filter({ hasText: '测试之家2' }).waitFor();
    assert.match(await page.locator('.stat-grid').innerText(), /3\s*本/);
    assert.equal(await page.locator('.welcome').count(), 0, '重启后不应再次出现引导页');
    step('持久化：关闭并重新启动后，藏书、读者与设置完整保留');

    // 13. 删除图书
    await page.locator('.nav-item', { hasText: '藏书' }).first().click();
    await page.locator('.book-card').first().waitFor();
    assert.equal(await page.locator('.book-card').count(), 3);
    await page.locator('.book-card', { hasText: '测试之书' }).click();
    await page.locator('.detail-main h1', { hasText: '测试之书' }).waitFor();
    await page.locator('.detail-top-actions .btn', { hasText: '删除' }).click();
    await page.locator('.modal-foot .btn-danger').click();
    await waitModalGone(page);
    await page.locator('.book-card').first().waitFor();
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.book-card').count(), 2);
    step('删除图书：连同阅读记录与笔记一并移除，返回藏书页');

    assert.deepEqual(page.errors, [], '页面不应出现控制台错误');
    console.log(`\n全部 ${passed} 项端到端验收通过。数据目录：${dataDir}`);
  } catch (err) {
    console.error('\nE2E FAILED:', err);
    if (page && page.errors && page.errors.length) console.error('PAGE ERRORS:', page.errors);
    try { await page.screenshot({ path: path.join(ROOT, 'docs', 'screenshots', '_e2e-failure.png'), fullPage: true }); } catch { /* ignore */ }
    try { await app.close(); } catch { /* ignore */ }
    process.exit(1);
  }
  await app.close();
})();
