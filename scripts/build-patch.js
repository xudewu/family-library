'use strict';

/**
 * 构建业务增量补丁包（app.asar 热替换）与 latest.yml / patch.yml 更新清单。
 *
 * 完整安装包 = Electron 运行时 + app.asar.unpacked 依赖 + app.asar 业务代码；
 * 每次发版额外产出仅含新 app.asar 的 gzip 补丁（通常几百 KB）与 patch.yml。
 * 客户端检测到 Electron 版本与生产依赖未变、且安装目录可写时只下载补丁，
 * 否则自动回退完整安装包。
 *
 * latest.yml 由本脚本从最终安装包计算 sha512 与 size 生成，供客户端检查更新。
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const sha512Base64 = (buf) => crypto.createHash('sha512').update(buf).digest('base64');

function computeDepsSignature(dependencies) {
  const deps = dependencies && typeof dependencies === 'object' ? dependencies : {};
  const pairs = Object.keys(deps).sort().map((k) => `${k}@${deps[k]}`);
  return crypto.createHash('sha256').update(pairs.join('\n')).digest('hex');
}

function readElectronVersion(root = ROOT) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'electron', 'package.json'), 'utf8')).version;
  } catch (_) {
    return '';
  }
}

function writeLatestYml({ releaseDir, version, exeFileName, distDir }) {
  const exePath = path.join(releaseDir, exeFileName);
  if (!fs.existsSync(exePath)) throw new Error(`找不到安装包：${exePath}`);
  const buf = fs.readFileSync(exePath);
  const yml = [
    `version: ${version}`,
    'files:',
    `  - url: ${exeFileName}`,
    `    sha512: ${sha512Base64(buf)}`,
    `    size: ${buf.length}`,
    '',
  ].join('\n');
  const ymlPath = path.join(distDir, 'latest.yml');
  fs.writeFileSync(ymlPath, yml, 'utf8');
  return { ymlPath, size: buf.length, sha512: sha512Base64(buf) };
}

function buildPatch({ root = ROOT, distDir = path.join(root, 'release'), unpackedDir = '' } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = pkg.version;
  const resourcesDir = unpackedDir || path.join(distDir, 'win-unpacked', 'resources');
  const asarPath = path.join(resourcesDir, 'app.asar');
  if (!fs.existsSync(asarPath)) {
    throw new Error(`找不到 app.asar：${asarPath}，请先执行 electron-builder 构建。`);
  }
  const asarBuf = fs.readFileSync(asarPath);
  const asarSha512 = sha512Base64(asarBuf);
  const patchBuf = zlib.gzipSync(asarBuf, { level: 9 });
  const patchSha512 = sha512Base64(patchBuf);
  const patchName = `familyshelf-patch-${version}.bin`;
  const patchPath = path.join(distDir, patchName);
  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(patchPath, patchBuf);

  const meta = {
    version,
    electron: readElectronVersion(root),
    depsSignature: computeDepsSignature(pkg.dependencies),
    asarSha512,
    asarSize: asarBuf.length,
    path: patchName,
    sha512: patchSha512,
    size: patchBuf.length,
    generatedAt: new Date().toISOString(),
  };
  const yml = [
    `version: ${meta.version}`,
    `electron: ${meta.electron}`,
    `depsSignature: ${meta.depsSignature}`,
    `asarSha512: ${meta.asarSha512}`,
    `asarSize: ${meta.asarSize}`,
    'files:',
    `  - url: ${meta.path}`,
    `    sha512: ${meta.sha512}`,
    `    size: ${meta.size}`,
    `generatedAt: '${meta.generatedAt}'`,
    '',
  ].join('\n');
  const ymlPath = path.join(distDir, 'patch.yml');
  fs.writeFileSync(ymlPath, yml, 'utf8');
  fs.writeFileSync(path.join(distDir, 'patch-meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  return { ...meta, patchPath, ymlPath, yml };
}

if (require.main === module) {
  try {
    const releaseDir = path.resolve(ROOT, process.argv[2] || 'release');
    const result = buildPatch({ distDir: releaseDir, unpackedDir: path.join(releaseDir, 'win-unpacked', 'resources') });
    const exeFileName = `FamilyShelf-Setup-${result.version}.exe`;
    const latest = writeLatestYml({ releaseDir, version: result.version, exeFileName, distDir: releaseDir });
    console.log(
      `[build-patch] v${result.version} electron=${result.electron} ` +
      `app.asar=${(result.asarSize / 1024).toFixed(0)}KB -> patch=${(result.size / 1024).toFixed(0)}KB (${result.path}); ` +
      `latest.yml ready (${(latest.size / 1048576).toFixed(1)} MB)`
    );
  } catch (err) {
    console.error('[build-patch] failed:', err && err.message ? err.message : err);
    process.exitCode = 1;
  }
}

module.exports = { buildPatch, writeLatestYml, computeDepsSignature, sha512Base64, readElectronVersion };
