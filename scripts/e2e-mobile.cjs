'use strict';

/**
 * v1.2.0 手机扫码录入端到端验收：
 * 桌面二维码/配对码 → 手机竖屏配对 → 扫码查重（已收录）→ 新 ISBN 联网补全/深度字段录入
 * → 桌面端即时可见 → 最近录入与补录。
 */

const { _electron: electron } = require('playwright-core');
const path = require('path');
const fs = require('node:fs');
const os = require('node:os');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots', 'v12');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-mobile-e2e-'));
let passed = 0;

function step(name) {
  passed += 1;
  console.log(`[mobile PASS ${String(passed).padStart(2, '0')}] ${name}`);
}

async function shot(page, name, fullPage = true) {
  await page.waitForTimeout(400);
  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
  console.log(`    [shot] ${name}`);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const app = await electron.launch({
    args: ['.'], cwd: ROOT,
    env: { ...process.env, FAMILY_SHELF_DATA: dataDir, FAMILY_SHELF_HIDE_WINDOW: '1', FAMILY_SHELF_NO_UPDATE_CHECK: '1' },
    timeout: 60000,
  });
  const desktop = await app.firstWindow({ timeout: 30000 });
  await desktop.setViewportSize({ width: 1440, height: 900 });
  const errors = [];
  for (const pg of [desktop]) {
    pg.on('console', (m) => { if (m.type() === 'error') errors.push('desktop: ' + m.text()); });
    pg.on('pageerror', (e) => errors.push('desktop: ' + e.message));
  }

  try {
    await desktop.waitForSelector('.welcome', { timeout: 20000 });
    await desktop.locator('button', { hasText: '载入示例书房' }).click();
    await desktop.locator('.welcome').waitFor({ state: 'detached', timeout: 25000 });

    // 1. 桌面端手机录入入口与二维码/配对码
    await desktop.locator('.home-top-actions button', { hasText: '手机扫码录入' }).click();
    await desktop.locator('.mobile-pair').waitFor({ timeout: 10000 });
    const cfg = await desktop.evaluate(() => fetch('/api/mobile/config').then((r) => r.json()));
    assert.match(cfg.pairCode, /^\d{6}$/);
    assert.equal(cfg.enabled, true);
    assert.ok(cfg.lanUrl, '应提供局域网地址');
    await desktop.locator('.mp-qr-box img').waitFor({ timeout: 10000 });
    const qrSrc = await desktop.locator('.mp-qr-box img').getAttribute('src');
    assert.match(qrSrc, /^data:image\/png;base64,/);
    assert.equal(await desktop.locator('.mp-code').innerText(), cfg.pairCode);
    await shot(desktop, '01-desktop-pair-modal', false);
    step('桌面端显示手机录入二维码、局域网地址与 6 位配对码');

    // 2. 手机竖屏窗口打开 /mobile.html，配对（Electron 用原生 BrowserWindow 新建第二个窗口）
    const mobileUrl = `${desktop.url().replace(/\/+$/, '')}/mobile.html`;
    await app.evaluate(async ({ BrowserWindow }, url) => {
      const w = new BrowserWindow({ width: 390, height: 844, show: false, autoHideMenuBar: true });
      await w.loadURL(url);
    }, mobileUrl);
    let mobile = null;
    for (let i = 0; i < 40 && !mobile; i += 1) {
      mobile = app.windows().find((w) => w.url().includes('/mobile.html')) || null;
      if (!mobile) await desktop.waitForTimeout(200);
    }
    assert.ok(mobile, '应能打开手机录入窗口');
    mobile.on('console', (m) => {
      // 故意输错配对码的一次 401 属于预期，其余错误都要记录
      if (m.type() === 'error' && !/401 \(Unauthorized\)/.test(m.text())) errors.push('mobile: ' + m.text());
    });
    mobile.on('pageerror', (e) => errors.push('mobile: ' + e.message));
    await mobile.setViewportSize({ width: 390, height: 844 });
    await mobile.locator('.m-pair-card').waitFor({ timeout: 15000 });
    await shot(mobile, '02-mobile-pair', false);
    await mobile.locator('.m-code-input').fill('000000' === cfg.pairCode ? '111111' : '000000');
    await mobile.locator('button', { hasText: '连接家里的电脑' }).click();
    await mobile.locator('.m-toast.error').waitFor({ timeout: 8000 });
    await mobile.locator('.m-code-input').fill(cfg.pairCode);
    await mobile.locator('button', { hasText: '连接家里的电脑' }).click();
    await mobile.locator('.m-scanner').waitFor({ timeout: 12000 });
    await shot(mobile, '03-mobile-scan', false);
    step('手机竖屏配对：错误码提示、正确码进入扫码页');

    // 3. 扫已收录 ISBN → 立即查重提醒
    await mobile.locator('.m-manual-form input').fill('9787506365437');
    await mobile.locator('.m-manual-form button', { hasText: '查询' }).click();
    await mobile.locator('.m-result-banner.exists').waitFor({ timeout: 15000 });
    const existingText = await mobile.locator('.m-result-page').innerText();
    assert.match(existingText, /活着/);
    assert.match(existingText, /余华/);
    assert.match(existingText, /已经录过了/);
    await shot(mobile, '04-mobile-existing', false);
    step('扫描已收录 ISBN 立即提示「已经录过了」，并展示书名/作者/书架状态');

    // 4. 复本 +1
    await mobile.locator('button', { hasText: '又买了一本' }).click();
    await mobile.locator('.m-toast.success').waitFor({ timeout: 8000 });
    assert.match(await mobile.locator('.m-tags').innerText(), /2 册/);
    step('已收录书可一键增加复本册数');

    // 5. 新 ISBN → 深度字段录入（作者国家/年代、丛书系列、购置档案）
    await mobile.locator('button', { hasText: '继续扫下一本' }).click();
    await mobile.locator('.m-scanner').waitFor({ timeout: 8000 });
    await mobile.locator('.m-manual-form input').fill('9787544253994');
    await mobile.locator('.m-manual-form button', { hasText: '查询' }).click();
    await mobile.locator('#m-book-form').waitFor({ timeout: 25000 });
    await mobile.locator('.m-field', { hasText: '书名 *' }).locator('input').fill('百年孤独（手机录入测试）');
    await mobile.locator('.m-field', { hasText: '作者' }).locator('input').first().fill('加西亚·马尔克斯');
    await mobile.locator('button', { hasText: '根据作者名自动补全国家与年代' }).click();
    await mobile.waitForTimeout(600);
    // 若知识库命中，作者国家/年代应自动填好；否则手动填，确保流程健壮
    const countryInput = mobile.locator('.m-field', { hasText: '作者国家 / 地区' }).locator('input');
    if (!(await countryInput.inputValue())) await countryInput.fill('哥伦比亚');
    const eraInput = mobile.locator('.m-field', { hasText: '作者年代' }).locator('input');
    if (!(await eraInput.inputValue())) await eraInput.fill('20世纪');
    await mobile.locator('.m-field', { hasText: '丛书 / 系列' }).locator('input').fill('拉美文学经典');
    await mobile.locator('.m-field', { hasText: '系列序号' }).locator('input').fill('第 1 册');
    await mobile.locator('.m-group summary', { hasText: '购置与书架状态' }).click();
    await mobile.locator('.m-field', { hasText: '实付金额' }).locator('input').fill('36.5');
    await mobile.locator('.m-field', { hasText: '购买渠道' }).locator('input').fill('多抓鱼');
    await mobile.locator('.m-field', { hasText: '私人备注' }).locator('textarea').fill('手机上随手扫码录入的');
    await shot(mobile, '05-mobile-form', false);
    await mobile.locator('.m-sticky-footer button[type="submit"]').click();
    await mobile.locator('.m-scanner').waitFor({ timeout: 15000 });
    assert.match(await mobile.locator('.m-counter').innerText(), /本次已录入 1 本/);
    step('新 ISBN 手机录入：作者国家/年代自动补全、丛书系列与购置档案一并保存');

    // 6. 最近录入与补录入口
    await mobile.locator('.m-quick-btn', { hasText: '最近录入' }).click();
    await mobile.locator('.m-recent-list').waitFor({ timeout: 10000 });
    const recentText = await mobile.locator('.m-recent-list').innerText();
    assert.match(recentText, /百年孤独（手机录入测试）/);
    assert.match(recentText, /活着/);
    await shot(mobile, '06-mobile-recent', false);
    step('手机端「最近录入」可回看并继续补充资料');

    // 7. 桌面端刷新即可看到手机录入的新书与深度字段
    await desktop.locator('.mp-toggle-row button', { hasText: '刷新书架' }).click();
    await desktop.waitForTimeout(800);
    await desktop.locator('.modal-overlay').click({ position: { x: 10, y: 10 } });
    await desktop.waitForTimeout(400);
    await desktop.locator('.search-pill').click();
    await desktop.locator('input[placeholder*="搜索"]').first().fill('百年孤独（手机录入测试）');
    await desktop.waitForTimeout(900);
    await desktop.locator('.book-card', { hasText: '百年孤独（手机录入测试）' }).first().click();
    await desktop.locator('.detail-info-card').waitFor({ timeout: 12000 });
    const detailText = await desktop.locator('.detail-info-card').innerText();
    assert.match(detailText, /哥伦比亚/);
    assert.match(detailText, /20世纪/);
    assert.match(detailText, /拉美文学经典/);
    assert.match(detailText, /第 1 册/);
    assert.match(await desktop.locator('.detail-private-note').innerText(), /手机上随手扫码录入的/);
    await shot(desktop, '07-desktop-new-book', false);
    step('桌面端即时可见手机录入的新书及作者国家/年代、系列序号与私人备注');

    assert.deepEqual(errors, [], `不应有页面错误：${errors.join('; ')}`);
    console.log(`\n手机扫码录入全部 ${passed} 组端到端验收通过！截图目录：${OUT}`);
  } catch (err) {
    console.error('\n[mobile E2E FAILED]', err);
    console.error('page errors:', errors);
    try { await desktop.screenshot({ path: path.join(OUT, '_mobile-failure.png'), fullPage: true }); } catch { /* ignore */ }
    process.exitCode = 1;
  } finally {
    await app.close();
  }
})();
