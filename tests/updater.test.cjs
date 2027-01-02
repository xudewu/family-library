'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const D = require('../server/update-download.cjs');
const P = require('../server/update-patch.cjs');
const U = require('../server/updater.cjs');
const { startTestServer } = require('./helpers.cjs');

const FEED = { owner: 'xudewu', repo: 'family-library' };
const sha512 = (buf) => crypto.createHash('sha512').update(buf).digest('base64');

function makeCurlImpl(responses) {
  return (cmd, argv) => {
    const url = argv[argv.length - 1];
    let text = '';
    for (const [key, value] of Object.entries(responses)) {
      if (url.includes(key)) { text = value; break; }
    }
    return Promise.resolve({ exitCode: text ? 0 : 22, stdout: text, stderr: text ? '' : 'not found' });
  };
}

function latestYml(version, fileName, buf) {
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${fileName}`,
    `    sha512: ${sha512(buf)}`,
    `    size: ${buf.length}`,
    '',
  ].join('\n');
}

function patchYml(version, fileName, patchBuf, asarBuf, extra = {}) {
  return [
    `version: ${version}`,
    `electron: ${extra.electron || '45.8.2'}`,
    `depsSignature: ${extra.depsSignature || P.computeDepsSignature({ express: '^4.21.2' })}`,
    `asarSha512: ${sha512(asarBuf)}`,
    `asarSize: ${asarBuf.length}`,
    'files:',
    `  - url: ${fileName}`,
    `    sha512: ${sha512(patchBuf)}`,
    `    size: ${patchBuf.length}`,
    '',
  ].join('\n');
}

test('版本号比较与更新网络设置规范化', () => {
  assert.equal(P.compareVersions('1.3.2', '1.3.1'), 1);
  assert.equal(P.compareVersions('1.3.1', '1.3.1'), 0);
  assert.equal(P.compareVersions('1.2.9', '1.3.0'), -1);
  assert.equal(P.compareVersions('v1.4.0', '1.3.1'), 1);

  const net = D.normalizeUpdateNet({ mode: 'hack', customPrefix: 'ftp://bad', proxy: 'javascript:alert', concurrency: 99 });
  assert.equal(net.mode, 'auto');
  assert.equal(net.customPrefix, '');
  assert.equal(net.proxy, '');
  assert.equal(net.concurrency, 16);
});

test('latest.yml 与 patch.yml 解析', () => {
  const buf = Buffer.from('fake-installer');
  const info = D.readLatestYml(latestYml('1.3.2', 'FamilyShelf-Setup-1.3.2.exe', buf), FEED);
  assert.equal(info.version, '1.3.2');
  assert.equal(info.asset.fileName, 'FamilyShelf-Setup-1.3.2.exe');
  assert.equal(info.asset.size, buf.length);
  assert.equal(info.asset.sha512, sha512(buf));
  assert.equal(info.asset.url, 'https://github.com/xudewu/family-library/releases/download/v1.3.2/FamilyShelf-Setup-1.3.2.exe');
  assert.equal(D.readLatestYml('not a yml', FEED), null);

  const asar = Buffer.from('new-asar-content');
  const patch = zlib.gzipSync(asar, { level: 9 });
  const p = P.readPatchYml(patchYml('1.3.2', 'familyshelf-patch-1.3.2.bin', patch, asar));
  assert.equal(p.version, '1.3.2');
  assert.equal(p.asset.sha512, sha512(patch));
  assert.equal(p.asarSha512, sha512(asar));
  assert.deepEqual(P.inflateAndVerifyPatch(patch, p), asar);
  assert.throws(() => P.inflateAndVerifyPatch(Buffer.from('broken'), p), /补丁包 SHA512 不匹配/);
  const badGzip = Buffer.from('not-a-gzip');
  assert.throws(
    () => P.inflateAndVerifyPatch(badGzip, { asset: { sha512: sha512(badGzip) }, asarSha512: sha512(asar) }),
    /解压失败/
  );
});

test('增量补丁适用性判据', () => {
  const asar = Buffer.from('asar');
  const patch = zlib.gzipSync(asar);
  const parsed = P.readPatchYml(patchYml('1.3.2', 'familyshelf-patch-1.3.2.bin', patch, asar));
  const runtime = {
    currentVersion: '1.3.1',
    electronVersion: '45.8.2',
    depsSignature: P.computeDepsSignature({ express: '^4.21.2' }),
    installProbe: { ok: true },
  };
  assert.equal(P.isPatchApplicable(parsed, runtime, '1.3.2').ok, true);
  assert.equal(P.isPatchApplicable(parsed, runtime, '1.3.3').reason, 'version-mismatch');
  assert.equal(P.isPatchApplicable(parsed, { ...runtime, electronVersion: '44.0.0' }, '1.3.2').reason, 'electron-mismatch');
  assert.equal(P.isPatchApplicable(parsed, { ...runtime, installProbe: { ok: false, reason: 'not-writable' } }, '1.3.2').reason, 'not-writable');
});

test('检查更新：GitHub API 优先，返回补丁或回退完整包', async () => {
  const exe = Buffer.from('setup-132');
  const asar = Buffer.from('new-app-asar');
  const patch = zlib.gzipSync(asar);
  const lyml = latestYml('1.3.2', 'FamilyShelf-Setup-1.3.2.exe', exe);
  const pym = patchYml('1.3.2', 'familyshelf-patch-1.3.2.bin', patch, asar);
  const apiJson = JSON.stringify({
    tag_name: 'v1.3.2',
    body: '修复国内网络搜索',
    published_at: '2026-12-30T10:00:00Z',
    assets: [
      { id: 1, name: 'latest.yml', browser_download_url: 'https://github.com/xudewu/family-library/releases/download/v1.3.2/latest.yml' },
      { id: 2, name: 'FamilyShelf-Setup-1.3.2.exe', browser_download_url: 'https://github.com/xudewu/family-library/releases/download/v1.3.2/FamilyShelf-Setup-1.3.2.exe' },
      { id: 3, name: 'patch.yml', browser_download_url: 'https://github.com/xudewu/family-library/releases/download/v1.3.2/patch.yml' },
      { id: 4, name: 'familyshelf-patch-1.3.2.bin', browser_download_url: 'https://github.com/xudewu/family-library/releases/download/v1.3.2/familyshelf-patch-1.3.2.bin' },
    ],
  });
  const curlImpl = makeCurlImpl({
    'api.github.com/repos/xudewu/family-library/releases/latest': apiJson,
    'releases/assets/1': lyml,
    'releases/assets/3': pym,
  });

  const runtime = {
    electronVersion: '45.8.2',
    depsSignature: P.computeDepsSignature({ express: '^4.21.2' }),
    installProbe: { ok: true },
  };
  const res = await U.checkForUpdate({ currentVersion: '1.3.1', runtime, curlImpl });
  assert.equal(res.hasUpdate, true);
  assert.equal(res.latestVersion, '1.3.2');
  assert.equal(res.channel, 'GitHub API');
  assert.equal(res.notes, '修复国内网络搜索');
  assert.equal(res.updateKind, 'patch');
  assert.equal(res.full.apiAssetUrl, 'https://api.github.com/repos/xudewu/family-library/releases/assets/2');
  assert.equal(res.patch.asset.apiAssetUrl, 'https://api.github.com/repos/xudewu/family-library/releases/assets/4');

  const same = await U.checkForUpdate({ currentVersion: '1.3.2', runtime, curlImpl });
  assert.equal(same.hasUpdate, false);

  const noPatch = await U.checkForUpdate({ currentVersion: '1.3.1', runtime: { ...runtime, installProbe: { ok: false, reason: 'not-writable' } }, curlImpl });
  assert.equal(noPatch.updateKind, 'full');
  assert.equal(noPatch.patchReason, 'not-writable');
});

test('检查更新：更新源不可达时抛出明确错误', async () => {
  await assert.rejects(
    () => U.checkForUpdate({ currentVersion: '1.3.1', curlImpl: makeCurlImpl({}) }),
    (err) => err.code === 'UPDATE_SOURCE_UNREACHABLE'
  );
});

test('Range 并发下载与 SHA512 校验（真实 curl + 本地 HTTP 服务）', async () => {
  const payload = crypto.randomBytes(700 * 1024);
  const digest = sha512(payload);
  const server = http.createServer((req, res) => {
    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      const from = Number(m[1]);
      const to = m[2] ? Math.min(payload.length - 1, Number(m[2])) : payload.length - 1;
      res.writeHead(206, { 'Content-Range': `bytes ${from}-${to}/${payload.length}`, 'Content-Length': to - from + 1 });
      res.end(payload.subarray(from, to + 1));
    } else {
      res.writeHead(200, { 'Content-Length': payload.length });
      res.end(payload);
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/FamilyShelf-Setup-1.3.2.exe`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-updater-test-'));
  const progress = [];
  try {
    const out = await D.downloadAsset({
      assetUrl: url,
      destPath: path.join(dir, 'setup.exe'),
      size: payload.length,
      sha512: digest,
      net: { ...D.DEFAULT_UPDATE_NET, mode: 'direct', concurrency: 4 },
      candidates: [{ id: 'local', label: 'local', url, headers: {} }],
      onProgress: (p) => progress.push(p.percent),
    });
    assert.equal(out.ok, true);
    assert.deepEqual(fs.readFileSync(out.path), payload);
    assert.equal(out.parts, 4);
    assert.equal(progress.at(-1), 100);

    await assert.rejects(
      () => D.downloadAsset({
        assetUrl: url,
        destPath: path.join(dir, 'bad.exe'),
        size: payload.length,
        sha512: sha512(Buffer.from('wrong')),
        net: { ...D.DEFAULT_UPDATE_NET, mode: 'direct', concurrency: 2 },
        candidates: [{ id: 'local', label: 'local', url, headers: {} }],
      }),
      /SHA512 校验未通过/
    );
    assert.equal(fs.existsSync(path.join(dir, 'bad.exe')), false);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('更新设置持久化且局域网手机端不可访问', async () => {
  const srv = await startTestServer();
  try {
    const before = await srv.get('/api/update-settings');
    assert.equal(before.status, 200);
    assert.equal(before.data.autoCheck, true);
    assert.equal(before.data.net.mode, 'auto');

    const put = await srv.put('/api/update-settings', { autoCheck: false, net: { mode: 'mirror', mirrorId: 'gh-proxy.org' } });
    assert.equal(put.status, 200);
    assert.equal(put.data.autoCheck, false);
    assert.equal(put.data.net.mirrorId, 'gh-proxy.org');

    const lanSrv = await startTestServer({ isLoopbackFn: () => false });
    try {
      const lan = await lanSrv.get('/api/update-settings', { 'x-pair-code': 'wrong' });
      assert.equal(lan.status, 403);
      const lanPut = await lanSrv.put('/api/update-settings', { autoCheck: true }, { 'x-pair-code': 'wrong' });
      assert.equal(lanPut.status, 403);
    } finally {
      await lanSrv.close();
    }
  } finally {
    await srv.close();
  }
});
