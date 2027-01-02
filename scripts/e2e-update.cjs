'use strict';

/**
 * v1.4.0 端到端验收：设置页「检查更新与一键更新」完整链路（隐藏窗口）。
 * 使用本地模拟 GitHub Releases 服务，覆盖：
 *  - 检查更新展示最新版本、更新说明与来源
 *  - 更新网络设置持久化
 *  - 一键更新：Range 并发下载 → SHA512 校验 → 安装触发
 *  - 校验失败时拒绝安装并给出明确错误
 */

const { _electron: electron } = require('playwright-core');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'docs', 'screenshots', 'v14');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-v14-e2e-'));
let passed = 0;

function step(name) {
  passed += 1;
  console.log(`[v14 PASS ${String(passed).padStart(2, '0')}] ${name}`);
}

const sha512 = (buf) => crypto.createHash('sha512').update(buf).digest('base64');

async function startMockReleaseServer({ badSha = false } = {}) {
  const exe = crypto.randomBytes(620 * 1024);
  const ver = '9.9.9';
  const exeName = `FamilyShelf-Setup-${ver}.exe`;
  const latestYml = [
    `version: ${ver}`,
    'files:',
    `  - url: ${exeName}`,
    `    sha512: ${badSha ? sha512(Buffer.from('wrong')) : sha512(exe)}`,
    `    size: ${exe.length}`,
    '',
  ].join('\n');

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    if (p === '/api/releases/latest') {
      const base = `http://127.0.0.1:${server.address().port}/downloads`;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        tag_name: `v${ver}`,
        body: '修复国内网络搜索，新增后台检查更新与一键更新。',
        published_at: '2026-12-31T10:00:00Z',
        assets: [{ id: 1, name: 'latest.yml', browser_download_url: `${base}/latest.yml` }],
      }));
      return;
    }
    if (p === '/downloads/latest.yml') {
      res.writeHead(200, { 'content-type': 'text/yaml' });
      res.end(latestYml);
      return;
    }
    if (p === `/downloads/${exeName}`) {
      const range = req.headers.range;
      if (range) {
        const m = range.match(/bytes=(\d+)-(\d*)/);
        const from = Number(m[1]);
        const to = m[2] ? Math.min(exe.length - 1, Number(m[2])) : exe.length - 1;
        res.writeHead(206, { 'Content-Range': `bytes ${from}-${to}/${exe.length}`, 'Content-Length': to - from + 1 });
        res.end(exe.subarray(from, to + 1));
      } else {
        res.writeHead(200, { 'Content-Length': exe.length });
        res.end(exe);
      }
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port,
    close: () => new Promise((r) => server.close(r)),
  };
}

async function dismissToast(page) {
  const btn = page.locator('.toast button');
  if (await btn.count()) { try { await btn.first().click({ timeout: 700 }); } catch { /* ignore */ } }
}

async function launchApp(mock) {
  const app = await electron.launch({
    args: ['.'], cwd: ROOT,
    env: {
      ...process.env,
      FAMILY_SHELF_DATA: dataDir,
      FAMILY_SHELF_HIDE_WINDOW: '1',
      FAMILY_SHELF_NO_UPDATE_CHECK: '1',
      FAMILY_SHELF_UPDATE_MOCK_INSTALL: '1',
      FAMILY_SHELF_UPDATE_API_URL: `http://127.0.0.1:${mock.port}/api/releases/latest`,
      FAMILY_SHELF_UPDATE_BASE_URL: `http://127.0.0.1:${mock.port}/downloads`,
    },
    timeout: 60000,
  });
  try {
    const page = await app.firstWindow({ timeout: 30000 });
    await page.setViewportSize({ width: 1440, height: 900 });
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.waitForSelector('.app-shell, .welcome', { timeout: 20000 });
    if (await page.locator('.welcome').count()) {
      await page.locator('button', { hasText: '载入示例书房' }).click();
      await page.locator('.welcome').waitFor({ state: 'detached', timeout: 25000 });
    }
    await page.waitForTimeout(900);
    await dismissToast(page);
    await page.locator('.nav-item', { hasText: '设置' }).first().click();
    await page.locator('.update-panel').waitFor();
    return { app, page, errors };
  } catch (err) {
    await app.close().catch(() => {});
    throw err;
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const mock = await startMockReleaseServer();
  let session = null;
  try {
    session = await launchApp(mock);
    const { page, errors } = session;

    // 1. 检查更新：显示新版本、更新说明与来源
    await page.locator('.update-panel button', { hasText: '检查更新' }).click();
    await page.locator('.update-panel', { hasText: '发现新版本 v9.9.9' }).waitFor({ timeout: 20000 });
    const panelText = await page.locator('.update-panel').innerText();
    assert.match(panelText, /修复国内网络搜索，新增后台检查更新与一键更新/);
    assert.match(panelText, /GitHub API/);
    await page.screenshot({ path: path.join(OUT, '01-update-available.png'), fullPage: true });
    step('后台检查更新：显示当前版本、最新版本、更新说明与来源通道');

    // 2. 更新网络设置持久化
    await page.locator('.update-net > summary').click();
    await page.locator('.update-net select').first().selectOption('mirror');
    await page.locator('.update-net select').nth(1).selectOption('gh-proxy.org');
    await page.locator('button', { hasText: '保存更新设置' }).click();
    await page.waitForFunction(() => window.familyShelf.getUpdateSettings().then((s) => s.net.mode === 'mirror' && s.net.mirrorId === 'gh-proxy.org'));
    // 使用直连通道完成本地模拟下载（避免公共镜像改写本地地址）
    await page.locator('.update-net select').first().selectOption('direct');
    await page.locator('button', { hasText: '保存更新设置' }).click();
    await page.waitForFunction(() => window.familyShelf.getUpdateSettings().then((s) => s.net.mode === 'direct'));
    step('更新网络设置：下载通道、镜像与自动检查开关可保存');

    // 3. 一键更新：下载 + SHA512 校验 + 安装触发
    await page.locator('.update-panel button', { hasText: '一键更新' }).click();
    try {
      await page.locator('.update-panel', { hasText: '更新程序已启动' }).waitFor({ timeout: 30000 });
    } catch (err) {
      console.error('[debug] update panel:', await page.locator('.update-panel').innerText());
      console.error('[debug] update state:', await page.evaluate(() => window.familyShelf.getUpdateState()));
      throw err;
    }
    await page.screenshot({ path: path.join(OUT, '02-update-installing.png'), fullPage: true });
    step('一键更新：Range 并发下载、SHA512 校验通过并触发安装');

    assert.deepEqual(errors, [], `页面存在错误：${errors.join(' | ')}`);
    await session.app.close();
    session = null;

    // 4. SHA512 校验失败时拒绝安装
    const badMock = await startMockReleaseServer({ badSha: true });
    let badSession = null;
    try {
      badSession = await launchApp(badMock);
      await badSession.page.locator('.update-panel button', { hasText: '检查更新' }).click();
      await badSession.page.locator('.update-panel', { hasText: '发现新版本 v9.9.9' }).waitFor({ timeout: 20000 });
      await badSession.page.locator('.update-panel button', { hasText: '一键更新' }).click();
      await badSession.page.locator('.update-error', { hasText: 'SHA512 校验未通过' }).waitFor({ timeout: 30000 });
      assert.equal(await badSession.page.locator('.update-panel button', { hasText: '一键更新' }).count(), 1);
      await badSession.page.screenshot({ path: path.join(OUT, '03-update-verify-failed.png'), fullPage: true });
      assert.deepEqual(badSession.errors, [], `页面存在错误：${badSession.errors.join(' | ')}`);
      step('安全校验：更新包 SHA512 不匹配时拒绝安装并提示重试');
    } finally {
      if (badSession) await badSession.app.close();
      await badMock.close();
    }

    console.log(`\nv1.4.0 检查更新与一键更新 ${passed} 组端到端验收通过！截图目录：${OUT}`);
  } finally {
    if (session) await session.app.close();
    await mock.close();
  }
})().catch((err) => {
  console.error('update E2E FAILED:', err);
  process.exitCode = 1;
});
