'use strict';

/**
 * 打包版增量补丁更新端到端验收（隐藏窗口）：
 * 以真实打包后的 win-unpacked/FamilyShelf.exe 启动，向本地模拟 Release 服务
 * 提供 patch.yml + 真实生成的 familyshelf-patch-*.bin，验证：
 *  - 打包环境正确识别安装目录与依赖签名，选择增量补丁通道；
 *  - 下载补丁后通过补丁包 SHA512 与解压后 app.asar SHA512 双重校验；
 *  - 触发安装流程且页面无错误。
 */

const { _electron: electron } = require('playwright-core');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const RELEASE_DIR = process.argv[2] || path.join(ROOT, 'release-v140');
const EXE = path.join(RELEASE_DIR, 'win-unpacked', 'FamilyShelf.exe');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-patch-e2e-'));

async function startMock(feedVersion = '9.9.9') {
  const patchName = `familyshelf-patch-${feedVersion}.bin`;
  const patchBuf = fs.readFileSync(path.join(RELEASE_DIR, 'familyshelf-patch-1.4.0.bin'));
  const patchYml = fs.readFileSync(path.join(RELEASE_DIR, 'patch.yml'), 'utf8')
    .replace(/^version: .*$/m, `version: ${feedVersion}`)
    .replace(/url: familyshelf-patch-[^\s]+/, `url: ${patchName}`);
  const latestYml = [
    `version: ${feedVersion}`,
    'files:',
    '  - url: FamilyShelf-Setup-9.9.9.exe',
    `    sha512: ${Buffer.from('0').toString('base64')}`,
    '    size: 1024',
    '',
  ].join('\n');

  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const base = `http://127.0.0.1:${server.address().port}/downloads`;
    if (p === '/api/releases/latest') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        tag_name: `v${feedVersion}`,
        body: '增量补丁更新验证',
        published_at: '2026-12-31T10:00:00Z',
        assets: [
          { id: 1, name: 'latest.yml', browser_download_url: `${base}/latest.yml` },
          { id: 2, name: 'patch.yml', browser_download_url: `${base}/patch.yml` },
          { id: 3, name: patchName, browser_download_url: `${base}/${patchName}` },
        ],
      }));
      return;
    }
    if (p === '/downloads/latest.yml') { res.writeHead(200); res.end(latestYml); return; }
    if (p === '/downloads/patch.yml') { res.writeHead(200); res.end(patchYml); return; }
    if (p === `/downloads/${patchName}`) {
      const range = req.headers.range;
      if (range) {
        const m = range.match(/bytes=(\d+)-(\d*)/);
        const from = Number(m[1]);
        const to = m[2] ? Math.min(patchBuf.length - 1, Number(m[2])) : patchBuf.length - 1;
        res.writeHead(206, { 'Content-Range': `bytes ${from}-${to}/${patchBuf.length}`, 'Content-Length': to - from + 1 });
        res.end(patchBuf.subarray(from, to + 1));
      } else {
        res.writeHead(200, { 'Content-Length': patchBuf.length });
        res.end(patchBuf);
      }
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, close: () => new Promise((r) => server.close(r)) };
}

(async () => {
  if (!fs.existsSync(EXE)) throw new Error(`找不到打包程序：${EXE}`);
  const mock = await startMock();
  let app = null;
  try {
    app = await electron.launch({
      executablePath: EXE,
      args: [],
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
    const page = await app.firstWindow({ timeout: 30000 });
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.waitForSelector('.welcome', { timeout: 20000 });
    await page.locator('button', { hasText: '载入示例书房' }).click();
    await page.locator('.welcome').waitFor({ state: 'detached', timeout: 25000 });
    await page.waitForTimeout(600);
    await page.locator('.nav-item', { hasText: '设置' }).first().click();
    await page.locator('.update-panel').waitFor();

    const info = await page.evaluate(() => window.familyShelf.getInfo());
    assert.equal(info.packaged, true);
    assert.equal(info.version, '1.4.0');

    await page.locator('.update-panel button', { hasText: '检查更新' }).click();
    await page.locator('.update-panel', { hasText: '发现新版本 v9.9.9' }).waitFor({ timeout: 20000 });
    assert.match(await page.locator('.update-panel').innerText(), /增量补丁/);

    await page.locator('.update-panel button', { hasText: '一键更新' }).click();
    try {
      await page.locator('.update-panel', { hasText: '更新程序已启动' }).waitFor({ timeout: 30000 });
    } catch (err) {
      console.error('[debug] panel:', await page.locator('.update-panel').innerText());
      console.error('[debug] state:', await page.evaluate(() => window.familyShelf.getUpdateState()));
      throw err;
    }
    const state = await page.evaluate(() => window.familyShelf.getUpdateState());
    assert.equal(state.downloadKind, 'patch');
    assert.equal(state.lastError, '');
    assert.deepEqual(errors, [], `页面存在错误：${errors.join(' | ')}`);
    console.log('打包版增量补丁更新验收通过：503 KB 补丁下载 + 双重 SHA512 校验 + 安装触发');
  } finally {
    if (app) await app.close().catch(() => {});
    await mock.close();
  }
})().catch((err) => {
  console.error('packaged patch E2E FAILED:', err);
  process.exitCode = 1;
});
