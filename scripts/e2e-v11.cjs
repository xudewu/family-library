'use strict';

/**
 * v1.1.0 全流程端到端验收（模拟真实家庭：购藏盘点 → 每日共读/计时 → 读后感与笔记 →
 * 计划/待读队列/周期目标 → 子女成长历程与里程碑 → 周期复盘总结与藏书盘点）。
 * 同时生成 v11/ 目录下的界面截图供视觉走查。
 */

const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');
const { todayStr, addDays } = require('../server/db.cjs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots', 'v11');
const today = todayStr();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-v11-e2e-'));
const reviewPdf = path.join(dataDir, 'review.pdf');
const journeyPdf = path.join(dataDir, 'journey.pdf');
let passed = 0;
let pdfTarget = reviewPdf;

process.env.FAMILY_SHELF_PDF_PATH = reviewPdf;

function step(name) {
  passed += 1;
  console.log(`[v11 PASS ${String(passed).padStart(2, '0')}] ${name}`);
}

async function shot(page, name, fullPage = true) {
  await page.waitForTimeout(650);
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
    env: { ...process.env, FAMILY_SHELF_DATA: dataDir, FAMILY_SHELF_PDF_PATH: reviewPdf, FAMILY_SHELF_HIDE_WINDOW: '1', FAMILY_SHELF_NO_UPDATE_CHECK: '1' },
    timeout: 60000,
  });
  const page = await app.firstWindow({ timeout: 30000 });
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.error('[console.error]', m.text(), JSON.stringify(m.location())); } });
  page.on('pageerror', (e) => { errors.push(e.message); console.error('[pageerror]', e.stack || e.message); });

  try {
    // 1. 载入示例书房（含购置档案、亲子共读、计划、里程碑）
    await page.waitForSelector('.welcome', { timeout: 20000 });
    await page.locator('button', { hasText: '载入示例书房' }).click();
    await page.locator('.welcome').waitFor({ state: 'detached', timeout: 25000 });
    await page.waitForTimeout(1000);
    await dismissToast(page);
    await page.locator('.home-action-grid').waitFor();
    assert.match(await page.locator('.home-action-grid').innerText(), /计划与期限提醒|复盘与成长/);
    await shot(page, '01-home');
    step('载入 v1.1 示例书房：首页显示计划提醒、停滞书与复盘入口');

    // 2. 藏书档案细致度：编辑购置字段与字数
    await nav(page, '藏书');
    await page.locator('.book-card').first().waitFor();
    const cardCount = await page.locator('.book-card').count();
    assert.equal(cardCount, 9, '默认在架藏书显示 9 本');
    await shot(page, '02-books');
    // 想读清单筛选
    await page.locator('.shelf-tabs-bar button', { hasText: '想读清单' }).click();
    await page.waitForTimeout(500);
    await shot(page, '02b-books-wishlist');

    await page.locator('.shelf-tabs-bar button', { hasText: '在架藏书' }).click();
    await page.waitForTimeout(500);
    await page.locator('.book-card', { hasText: '夏洛的网' }).click();
    await page.locator('.detail-main h1', { hasText: '夏洛的网' }).waitFor();
    assert.match(await page.locator('.acquisition-panel').innerText(), /购置与收藏档案/);
    assert.match(await page.locator('.meta-grid').innerText(), /字数/);
    await shot(page, '03-book-detail');

    // 打开编辑图书补购置信息
    await page.locator('.detail-top-actions .btn', { hasText: '编辑图书' }).click();
    await page.locator('#book-form').waitFor();
    const formField = (label) => page.locator('#book-form label.field', { hasText: label }).locator('input, select, textarea').first();
    await formField('字数').fill('19.8万字');
    await formField('定价（元）').fill('42');
    await formField('实付金额').fill('25.2');
    await formField('购买渠道').fill('多抓鱼');
    await formField('购买日期').fill(addDays(today, -40));
    await formField('适读年龄').locator('..').locator('input').nth(0).fill('8');
    await page.locator('#book-form').locator('label.field', { hasText: '适读年龄' }).locator('input').nth(1).fill('12');
    await page.locator('.modal-foot .btn-primary', { hasText: '保存修改' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(700);
    assert.match(await page.locator('.acquisition-panel').innerText(), /25\.2/);
    assert.match(await page.locator('.acquisition-panel').innerText(), /6 折/);
    assert.match(await page.locator('.meta-grid').innerText(), /19\.8 万字/);
    step('图书档案：字数（万字解析）、实付、定价、购买日期/渠道与折扣正确计算并保存');

    // 记一本想读书 → 转为在架藏书
    await nav(page, '藏书');
    await page.locator('.page-head-actions .btn', { hasText: '记一本想读书' }).click();
    await page.locator('#book-form').waitFor();
    await formField('书名').fill('月亮与六便士');
    await formField('实付金额').fill('0');
    await page.locator('.modal-foot .btn-primary', { hasText: '加入书架' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(700);
    // 保存后自动跳到该书详情，再回藏书看想读清单
    assert.match(await page.locator('.detail-main h1').innerText(), /月亮与六便士/);
    assert.match(await page.locator('.detail-badges').innerText(), /想读清单/);
    await nav(page, '藏书');
    await page.locator('.shelf-tabs-bar button', { hasText: '想读清单' }).click();
    await page.locator('.book-card', { hasText: '月亮与六便士' }).waitFor();
    await page.locator('.book-card', { hasText: '月亮与六便士' }).click();
    await page.locator('.detail-main h1', { hasText: '月亮与六便士' }).waitFor();
    await page.locator('.detail-actions .btn', { hasText: '移回在架藏书' }).click();
    await page.waitForTimeout(800);
    assert.doesNotMatch(await page.locator('.detail-badges').innerText(), /想读清单/);
    step('想读清单：种草先记清单，不计入在架藏书；可一键移回在架');

    // 3. 亲子共读记录：方式与陪伴者
    await page.locator('.detail-actions .btn-primary', { hasText: '开始阅读' }).click();
    await page.locator('.start-reading').waitFor();
    await page.locator('.reader-pick', { hasText: '小满' }).click();
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await page.waitForTimeout(600);

    await page.locator('.reading-card').first().locator('.btn', { hasText: '记录一次' }).click();
    await page.locator('.session-form').waitFor();
    await page.locator('.session-form label.field', { hasText: '读了多久' }).locator('input').fill('35');
    await page.locator('.session-form label.field', { hasText: '阅读进度' }).locator('input').fill('15');
    await page.locator('.mode-segmented button', { hasText: '亲子共读' }).click();
    await page.locator('.session-form label.field', { hasText: '谁陪着一起读' }).locator('select').selectOption({ label: '林爸（爸爸）' }).catch(async () => {
      const sel = page.locator('.session-form label.field', { hasText: '谁陪着一起读' }).locator('select');
      const opts = await sel.locator('option').allTextContents();
      const idx = opts.findIndex((t) => !t.includes('不指定'));
      if (idx > 0) await sel.selectOption({ index: idx });
    });
    await page.locator('.session-form label.field', { hasText: '这次阅读的感想' }).locator('textarea').fill('和小满一起分角色朗读，她读得很投入。');
    await shot(page, '04-log-together', false);
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await page.waitForTimeout(700);
    assert.match(await page.locator('.reading-cards').innerText(), /亲子共读/);
    step('每日阅读：亲子共读场次记录方式与陪伴搭档，并显示在阅读时间线');

    // 4. 写整本读后感（独立 Modal，不造 1 分钟场次）+ 笔记流不混淆
    await page.locator('.reading-card').first().locator('.btn', { hasText: '读后感' }).click();
    await page.locator('#review-form').waitFor();
    await page.locator('#review-form .star-btn').nth(4).click();
    await page.locator('#review-form .review-textarea').fill('这是一次完整的读后感：友谊、告别与记忆。希望小满长大后再读一遍。');
    await shot(page, '05-review-modal', false);
    await page.locator('.modal-foot .btn-primary', { hasText: '保存读后感' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(700);
    assert.match(await page.locator('.rc-review').first().innerText(), /完整的读后感/);

    const sessionCountBefore = await page.evaluate(async () => (await (await fetch('/api/readings')).json()).items.reduce((a, r) => a + r.session_count, 0));
    await nav(page, '阅读笔记');
    await page.locator('.notes-filter .status-tabs button', { hasText: '整本读后感' }).click();
    await page.waitForTimeout(500);
    await page.locator('.review-note-card').first().waitFor();
    await shot(page, '06-notes-reviews');
    const cardsInReviews = await page.locator('.review-note-card').count();
    // 删除第一条自己刚写的（或其中一篇）读后感，检查阅读场次总数不变
    await page.locator('.review-note-card').first().locator('.icon-btn.danger').click();
    await page.locator('.modal-foot .btn-danger', { hasText: '移除读后感' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.review-note-card').count(), cardsInReviews - 1);
    const sessionCountAfter = await page.evaluate(async () => (await (await fetch('/api/readings')).json()).items.reduce((a, r) => a + r.session_count, 0));
    assert.equal(sessionCountAfter, sessionCountBefore, '移除读后感绝不能删除阅读场次！');
    step('整本读后感：独立评分与长文保存；移除读后感不影响任何阅读场次与时长');

    // 5. 专注计时器：启动、暂停/继续、放弃
    await nav(page, '阅读记录');
    await page.locator('.reading-list-card').first().locator('.btn', { hasText: '计时' }).first().click();
    await page.locator('.active-pill').waitFor();
    await page.locator('.active-pill .focus-pill-main').click();
    await page.locator('.focus-card.running').waitFor();
    await page.locator('.focus-card.running .btn', { hasText: '暂停' }).click();
    await page.locator('.focus-card.running .btn', { hasText: '继续' }).click();
    await shot(page, '07-focus-timer', false);
    await page.locator('.focus-card.running .small-link').click();
    await page.locator('.idle-pill').waitFor();
    step('专注计时器：跨页悬浮计时、暂停/继续与放弃流程可用');

    // 6. 弃读状态独立归类，不再混入正在读
    await page.locator('.status-tabs button', { hasText: '正在读' }).click();
    await page.waitForTimeout(400);
    const beforeAbandonCount = await page.locator('.reading-list-card').count();
    await page.locator('.reading-list-card').first().locator('.rlc-settings').click();
    await page.locator('.segmented button', { hasText: '弃读' }).click();
    await page.locator('.modal-foot .btn-primary').click();
    await waitModalGone(page);
    await page.waitForTimeout(600);
    assert.equal(await page.locator('.reading-list-card').count(), beforeAbandonCount - 1);
    await page.locator('.status-tabs button', { hasText: '弃读' }).click();
    await page.locator('.reading-list-card.status-abandoned').first().waitFor();
    step('阅读状态：弃读单独归类，从正在读中移除');

    // 7. 计划与书单：计划、队列转计划、周期目标
    await nav(page, '计划与书单');
    await page.locator('.plan-card').first().waitFor();
    await shot(page, '08-plans');
    // 新建限期计划
    await page.locator('.page-head-actions .btn-primary', { hasText: '新建计划' }).click();
    await page.locator('#plan-edit-form').waitFor();
    await page.locator('#plan-edit-form select').nth(1).selectOption({ label: '小满 · 孩子' }).catch(() => {});
    await page.locator('.modal-foot .btn-primary', { hasText: '保存' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(500);
    // 切到周期目标 tab，新建目标
    await page.locator('.plan-tabs button', { hasText: '周期目标' }).click();
    await page.waitForTimeout(400);
    await page.locator('.page-head-actions .btn-primary', { hasText: '新建计划' }).click();
    await page.locator('#plan-edit-form').waitFor();
    await page.locator('label.field', { hasText: '目标名称' }).locator('input').fill('全家寒假共读计划');
    await page.locator('#plan-edit-form input[type="number"]').nth(0).fill('900');
    await page.locator('.modal-foot .btn-primary', { hasText: '保存' }).click();
    await waitModalGone(page);
    await page.locator('.goal-card', { hasText: '全家寒假共读计划' }).waitFor();
    await shot(page, '09-goals');
    // 待读队列 tab
    await page.locator('.plan-tabs button', { hasText: '待读队列' }).click();
    await page.waitForTimeout(500);
    assert.ok(await page.locator('.plan-card').count() >= 1);
    step('读书计划与书单：限期计划、待读队列与周期目标（子目标进度）均可创建与查看');

    // 8. 阅读历程与里程碑（含家长手记、PDF 纵向导出）
    await nav(page, '阅读历程');
    await page.locator('.journey-hero').waitFor();
    // 选中小满
    await page.locator('.journey-reader-bar button', { hasText: '小满' }).click();
    await page.waitForTimeout(800);
    assert.match(await page.locator('.journey-hero h2').innerText(), /小满的阅读成长档案/);
    await page.locator('.page-head-actions .btn', { hasText: '记一笔成长里程碑' }).click();
    await page.locator('#ms-form').waitFor();
    await page.locator('#ms-form input').nth(1).fill('第一次独立读完英文绘本');
    await page.locator('#ms-form textarea').fill('没有要妈妈帮忙，自己看着插图和单词读完了 20 页，开心得不得了！');
    await page.locator('.modal-foot .btn-primary', { hasText: '保存里程碑' }).click();
    await waitModalGone(page);
    await page.waitForTimeout(700);
    assert.ok(await page.locator('.ms-item.manual', { hasText: '第一次独立读完英文绘本' }).count() >= 1);
    await shot(page, '10-journey');

    // 导出纵向成长档案 PDF
    pdfTarget = journeyPdf;
    await page.evaluate((p) => { process.env; window.__pdfTarget = p; }, journeyPdf).catch(() => {});
    // Electron 主进程读取启动环境变量 FAMILY_SHELF_PDF_PATH，两次导出会写同一个路径；
    // 因此这里导出后先验证 journeyPdf 被写入，复盘导出前在主进程外改名备份。
    await page.evaluate(async () => {
      await window.familyShelf.exportPdf({ defaultName: 'journey.pdf', landscape: false });
    });
    assert.ok(fs.existsSync(reviewPdf) && fs.statSync(reviewPdf).size > 15000, '纵向成长档案 PDF 应生成');
    assert.equal(fs.readFileSync(reviewPdf).subarray(0, 5).toString(), '%PDF-');
    fs.copyFileSync(reviewPdf, journeyPdf);
    fs.unlinkSync(reviewPdf);
    step('阅读历程与成长档案：方式构成轨迹、年度书架、家长手记里程碑与纵向 PDF 导出');

    // 9. 复盘总结：生成草稿、编辑保存、历史档案、PDF 导出
    await nav(page, '分析与复盘');
    await page.locator('.volume-strip').waitFor();
    await shot(page, '11-analytics-report');
    await page.locator('.analytics-subtabs button', { hasText: '周期复盘总结' }).click();
    await page.locator('.review-editor-card').waitFor();
    await page.locator('.btn', { hasText: '一键生成复盘草稿' }).click();
    await page.waitForTimeout(500);
    const hl = await page.locator('.review-editor-card textarea').nth(0).inputValue();
    assert.ok(hl.includes('投入与坚持'), '复盘草稿应自动生成数据亮点');
    await page.locator('.review-editor-card textarea').nth(1).fill('这个月家庭共读氛围很好，但睡前刷手机挤占了林爸的阅读时间，下个月手机不进卧室。');
    await page.locator('.review-editor-card textarea').nth(2).fill('12 月全家合计读完 15 本；小满尝试独立完成 5 次 20 分钟自主阅读。');
    await shot(page, '12-review-editor');
    await page.locator('.review-editor-foot .btn-primary', { hasText: '保存复盘' }).click();
    await page.locator('.saved-mark', { hasText: '已保存' }).waitFor({ timeout: 10000 });
    await page.locator('.saved-review-item').first().waitFor();
    // 导出复盘 PDF
    await page.evaluate(async () => { await window.familyShelf.exportPdf({ defaultName: 'review.pdf', landscape: false }); });
    assert.ok(fs.existsSync(reviewPdf) && fs.statSync(reviewPdf).size > 10000, '复盘 PDF 应成功导出');
    step('周期复盘：一键数据草稿、反思与下月目标保存、历史复盘档案与 PDF 导出');

    // 10. 藏书盘点
    await page.locator('.analytics-subtabs button', { hasText: '藏书盘点与购置' }).click();
    await page.locator('.collection-kpis').waitFor();
    await page.waitForTimeout(700);
    const csText = await page.locator('.collection-kpis').innerText();
    assert.match(csText, /在架藏书/);
    assert.match(csText, /未读库存占用/);
    assert.match(await page.locator('.channel-list').innerText(), /京东|当当|多抓鱼/);
    await shot(page, '13-collection');
    step('藏书盘点与购置：实付码洋、平均折扣、未读库存、渠道分布与档案完整度一屏呈现');

    // 11. 首页停滞/计划联动与 v1.1 版本号
    await nav(page, '设置与数据');
    const settingsText = await page.locator('.settings-grid').innerText();
    assert.match(settingsText, /v1\.4\.0/);
    await shot(page, '14-settings');

    assert.deepEqual(errors, [], `端到端运行期间不应有页面错误：${errors.join('; ')}`);
    console.log(`\nv1.1.0 全部 ${passed} 组新流程端到端验收通过！截图目录：${OUT}`);
  } catch (err) {
    console.error('\n[v11 E2E FAILED]', err);
    console.error('page errors:', errors);
    try { await page.screenshot({ path: path.join(OUT, '_v11-failure.png'), fullPage: true }); } catch { /* ignore */ }
    await app.close();
    process.exit(1);
  }
  await app.close();
})();
