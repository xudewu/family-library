'use strict';

/**
 * 家藏书架检查更新与一键更新编排层。
 *
 * 更新链路：
 *  1) checkForUpdate()：GitHub API 优先读取 latest.yml / patch.yml，失败回退直连与镜像；
 *  2) downloadUpdate()：满足条件时下载几百 KB 的 app.asar 增量补丁，否则下载完整安装包；
 *     两种方式都做 SHA512 校验（增量补丁还做二次解压校验）；
 *  3) installUpdate()：增量补丁在应用退出后热替换 app.asar 并重启；完整包以静默参数安装。
 *
 * 所有下载、校验、安装都不触碰用户数据目录 library.db / covers，升级后数据原样保留。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { getSetting, setSetting } = require('./db.cjs');
const D = require('./update-download.cjs');
const P = require('./update-patch.cjs');

const FEED = { owner: 'xudewu', repo: 'family-library' };
const UPDATE_NET_KEY = 'update_net';
const AUTO_CHECK_KEY = 'update_auto_check';

function getUpdateSettings(db) {
  let net = {};
  try { net = JSON.parse(getSetting(db, UPDATE_NET_KEY, '{}')); } catch (_) { net = {}; }
  const autoCheckRaw = getSetting(db, AUTO_CHECK_KEY, '1');
  return {
    autoCheck: autoCheckRaw !== '0',
    net: D.normalizeUpdateNet(net),
  };
}

function setUpdateSettings(db, body = {}) {
  const current = getUpdateSettings(db);
  const merged = { ...current.net, ...(body.net || {}) };
  const net = D.normalizeUpdateNet(merged);
  setSetting(db, UPDATE_NET_KEY, JSON.stringify(net));
  if (Object.prototype.hasOwnProperty.call(body, 'autoCheck')) {
    setSetting(db, AUTO_CHECK_KEY, body.autoCheck ? '1' : '0');
  }
  return getUpdateSettings(db);
}

/** 创建可取消的 curl 执行器（供下载与测速共用） */
function createCurlRunner() {
  const active = new Set();
  let canceled = false;
  const curlImpl = (cmd, argv, opts) => new Promise((resolve) => {
    if (canceled) return resolve({ exitCode: -1, stdout: '', stderr: '下载已取消' });
    try {
      const child = spawn(cmd, argv, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
      active.add(child);
      let stdout = '';
      let stderr = '';
      if (child.stdout) child.stdout.on('data', (d) => (stdout += d.toString()));
      if (child.stderr) child.stderr.on('data', (d) => (stderr += d.toString()));
      child.on('error', (e) => {
        active.delete(child);
        resolve({ exitCode: -1, stdout, stderr: stderr || String(e.message || e) });
      });
      child.on('close', (code) => {
        active.delete(child);
        resolve({ exitCode: code, stdout, stderr });
      });
    } catch (e) {
      resolve({ exitCode: -1, stdout: '', stderr: String(e && e.message ? e.message : e) });
    }
  });
  return {
    curlImpl,
    cancel() {
      canceled = true;
      for (const child of [...active]) {
        try { child.kill(); } catch (_) {}
      }
    },
    get canceled() { return canceled; },
  };
}

/**
 * 检查是否有新版本。
 * runtime: { electronVersion, depsSignature, installProbe, resourcesDir, appAsarPath }
 */
async function checkForUpdate({
  currentVersion,
  net = D.DEFAULT_UPDATE_NET,
  runtime = null,
  curlImpl,
  feed = FEED,
} = {}) {
  const latest = await D.fetchLatestRelease({ feed, net, curlImpl });
  if (!latest || !latest.version) {
    const err = new Error('暂时无法连接更新服务器，请检查网络或稍后重试');
    err.code = 'UPDATE_SOURCE_UNREACHABLE';
    throw err;
  }
  const hasUpdate = P.compareVersions(latest.version, currentVersion) > 0;
  const result = {
    hasUpdate,
    currentVersion,
    latestVersion: latest.version,
    notes: latest.notes || '',
    publishedAt: latest.publishedAt || '',
    channel: latest.channel || 'GitHub',
    full: latest.asset,
    updateKind: '',
    patch: null,
    patchReason: '',
  };
  if (!hasUpdate) return result;

  if (runtime) {
    const patch = await D.fetchPatchYml({ feed, net, curlImpl, parser: P.readPatchYml });
    const check = P.isPatchApplicable(patch, { ...runtime, currentVersion }, latest.version);
    if (check.ok) {
      result.patch = patch;
      result.updateKind = 'patch';
      result.patchSize = patch.asset.size;
    } else {
      result.patchReason = check.reason;
      result.updateKind = 'full';
    }
  } else {
    result.updateKind = 'full';
  }
  return result;
}

/**
 * 下载更新包并校验。
 * 返回 { kind:'patch', asarPath, asarSha512, tempDir } 或 { kind:'full', installerPath, size, sha512, tempDir }
 */
async function downloadUpdate({
  target,
  net = D.DEFAULT_UPDATE_NET,
  tempDir = '',
  curlImpl,
  onProgress = () => {},
  feed = FEED,
} = {}) {
  if (!target || !target.hasUpdate) throw new Error('当前已是最新版本，无需下载');
  const dir = tempDir || fs.mkdtempSync(path.join(os.tmpdir(), 'family-shelf-update-'));
  fs.mkdirSync(dir, { recursive: true });

  if (target.updateKind === 'patch' && target.patch) {
    const patch = target.patch;
    const patchPath = path.join(dir, patch.asset.fileName || `familyshelf-patch-${target.latestVersion}.bin`);
    const apiAssetUrl = patch.asset.apiAssetUrl || '';
    const assetUrl = /^https?:\/\//i.test(patch.asset.fileName || '')
      ? patch.asset.fileName
      : `${D.releaseDownloadBase(feed, target.latestVersion)}/${patch.asset.fileName}`;
    const candidates = D.buildCandidates(assetUrl, net, apiAssetUrl);
    onProgress({ phase: 'download', percent: 0, kind: 'patch', label: '正在下载增量补丁…' });
    await D.downloadAsset({
      assetUrl,
      destPath: patchPath,
      size: patch.asset.size,
      sha512: patch.asset.sha512,
      net,
      candidates,
      curlImpl,
      onProgress: (p) => onProgress({ ...p, phase: 'download', kind: 'patch', label: '正在下载增量补丁…' }),
    });
    onProgress({ phase: 'verify', percent: 100, kind: 'patch', label: '正在校验并解包…' });
    const asarBuf = P.inflateAndVerifyPatch(fs.readFileSync(patchPath), patch);
    const asarPath = path.join(dir, 'app.asar.new');
    fs.writeFileSync(asarPath, asarBuf);
    try { fs.unlinkSync(patchPath); } catch (_) {}
    return { kind: 'patch', asarPath, asarSha512: patch.asarSha512, tempDir: dir };
  }

  const asset = target.full || {};
  const assetUrl = asset.url || '';
  if (!assetUrl) throw new Error('更新包地址无效，请稍后重试');
  const apiAssetUrl = asset.apiAssetUrl || (await D.resolveApiAssetUrl(assetUrl, { curlImpl }));
  const candidates = D.buildCandidates(assetUrl, net, apiAssetUrl);
  const installerPath = path.join(dir, asset.fileName || `FamilyShelf-Setup-${target.latestVersion}.exe`);
  onProgress({ phase: 'download', percent: 0, kind: 'full', label: '正在下载完整安装包…' });
  await D.downloadAsset({
    assetUrl,
    destPath: installerPath,
    size: asset.size,
    sha512: asset.sha512,
    net,
    candidates,
    curlImpl,
    onProgress: (p) => onProgress({ ...p, phase: 'download', kind: 'full', label: '正在下载完整安装包…' }),
  });
  return { kind: 'full', installerPath, size: asset.size, sha512: asset.sha512, tempDir: dir };
}

/**
 * 应用更新并退出当前进程。
 * patch：启动独立替换器，等主进程退出后替换 app.asar 并重启；
 * full：以静默参数启动 NSIS 安装器，然后退出应用让安装顺利完成。
 */
async function installUpdate({ download, runtime = {}, quit = () => {}, spawnImpl = spawn } = {}) {
  if (!download) throw new Error('没有可安装的更新包');
  if (download.kind === 'patch') {
    if (!runtime.appAsarPath || !runtime.resourcesDir) {
      throw new Error('无法确定应用安装目录，请改用完整安装包更新');
    }
    P.applyPatch({
      newAsarPath: download.asarPath,
      asarSha512: download.asarSha512,
      resourcesDir: runtime.resourcesDir,
      appAsarPath: runtime.appAsarPath,
      exePath: runtime.exePath || process.execPath,
      pid: process.pid,
      tempDir: path.join(os.tmpdir(), P.PATCH_TEMP_DIR),
      spawnImpl,
    });
    setTimeout(() => quit('patch'), 350);
    return { ok: true, kind: 'patch', restarting: true };
  }
  if (!download.installerPath || !fs.existsSync(download.installerPath)) {
    throw new Error('安装包不存在或已被清理，请重新下载');
  }
  const child = spawnImpl(download.installerPath, ['/S'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  if (child && typeof child.unref === 'function') child.unref();
  setTimeout(() => quit('full'), 900);
  return { ok: true, kind: 'full', restarting: true };
}

/** 清理一次下载会话产生的临时文件 */
function cleanupTempDir(dir) {
  if (!dir) return;
  const base = path.join(os.tmpdir(), 'family-shelf-update-');
  const patchBase = path.join(os.tmpdir(), P.PATCH_TEMP_DIR);
  if (!dir.startsWith(base) && !dir.startsWith(patchBase)) return;
  try {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isFile()) fs.unlinkSync(full);
    }
    fs.rmdirSync(dir);
  } catch (_) {}
}

module.exports = {
  FEED,
  UPDATE_NET_KEY,
  AUTO_CHECK_KEY,
  getUpdateSettings,
  setUpdateSettings,
  createCurlRunner,
  checkForUpdate,
  downloadUpdate,
  installUpdate,
  cleanupTempDir,
};
