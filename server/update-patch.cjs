'use strict';

/**
 * 业务增量补丁更新（resources/app.asar 热替换）。
 *
 * 只有全部条件满足才启用，否则自动回退完整安装包：
 *  - patch.yml 版本高于本机版本，且与 latest.yml 的最新完整包版本一致；
 *  - Electron 运行时版本与构建补丁时一致；
 *  - 生产依赖签名与构建补丁时一致；
 *  - 安装目录存在 app.asar 与 app.asar.unpacked/node_modules，且可写。
 *
 * 补丁是新 app.asar 的 gzip（远小于 117MB 完整安装包）。下载后先校验补丁 sha512，
 * 解压后再校验 app.asar sha512，双重校验通过才在应用退出后替换并重启。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const PATCH_YML_NAME = 'patch.yml';
const PATCH_TEMP_DIR = 'family-shelf-patch';

function sha512Base64(buf) {
  return crypto.createHash('sha512').update(buf).digest('base64');
}

function computeDepsSignature(dependencies) {
  const deps = dependencies && typeof dependencies === 'object' ? dependencies : {};
  const pairs = Object.keys(deps).sort().map((k) => `${k}@${deps[k]}`);
  return crypto.createHash('sha256').update(pairs.join('\n')).digest('hex');
}

function compareVersions(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function readPatchYml(text) {
  const s = String(text || '');
  const get = (key) => {
    const m = s.match(new RegExp(`^${key}:\\s*(\\S+)`, 'm'));
    return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '';
  };
  const version = get('version');
  const file = /^\s*-\s*url:\s*(\S+)\s*\r?\n\s*sha512:\s*(\S+)\s*\r?\n\s*size:\s*(\d+)/im.exec(s);
  if (!version || !file) return null;
  return {
    version,
    electron: get('electron'),
    depsSignature: get('depsSignature'),
    asarSha512: get('asarSha512'),
    asarSize: parseInt(get('asarSize'), 10) || 0,
    asset: {
      fileName: file[1].trim(),
      sha512: file[2].trim(),
      size: Number(file[3]),
    },
  };
}

function probeInstallDir({ resourcesDir, appAsarPath, unpackedDir } = {}) {
  const resDir = resourcesDir || (appAsarPath ? path.dirname(appAsarPath) : '');
  const asar = appAsarPath || (resDir ? path.join(resDir, 'app.asar') : '');
  const unpacked = unpackedDir || (resDir ? path.join(resDir, 'app.asar.unpacked') : '');
  const nodeModules = path.join(unpacked, 'node_modules');
  if (!resDir || !fs.existsSync(asar) || !fs.existsSync(nodeModules)) {
    return { ok: false, reason: 'missing-structure', resourcesDir: resDir, appAsarPath: asar, unpackedDir: unpacked };
  }
  const probe = path.join(resDir, `.fs-write-${process.pid}-${Date.now()}`);
  try {
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
  } catch (_) {
    return { ok: false, reason: 'not-writable', resourcesDir: resDir, appAsarPath: asar, unpackedDir: unpacked };
  }
  return { ok: true, reason: '', resourcesDir: resDir, appAsarPath: asar, unpackedDir: unpacked };
}

function isPatchApplicable(patch, runtimeInfo = {}, fullVersion = '') {
  if (!patch || !patch.version || !patch.asset || !patch.asset.sha512) {
    return { ok: false, reason: 'invalid-patch' };
  }
  const full = String(fullVersion || '').trim();
  if (full && compareVersions(patch.version, full) !== 0) {
    return { ok: false, reason: 'version-mismatch' };
  }
  if (compareVersions(patch.version, runtimeInfo.currentVersion || '0') <= 0) {
    return { ok: false, reason: 'not-newer' };
  }
  if (!patch.electron || !runtimeInfo.electronVersion || patch.electron !== runtimeInfo.electronVersion) {
    return { ok: false, reason: 'electron-mismatch' };
  }
  if (!patch.depsSignature || !runtimeInfo.depsSignature || patch.depsSignature !== runtimeInfo.depsSignature) {
    return { ok: false, reason: 'deps-mismatch' };
  }
  if (!patch.asarSha512) return { ok: false, reason: 'missing-asar-hash' };
  const probe = runtimeInfo.installProbe || {};
  if (!probe.ok) return { ok: false, reason: probe.reason || 'install-not-ready' };
  return { ok: true, reason: '' };
}

function inflateAndVerifyPatch(patchBuf, patch) {
  const actualPatchSha = sha512Base64(patchBuf);
  if (patch && patch.asset && patch.asset.sha512 && actualPatchSha !== patch.asset.sha512) {
    throw new Error('增量补丁校验未通过（补丁包 SHA512 不匹配）。');
  }
  let asarBuf;
  try {
    asarBuf = zlib.gunzipSync(patchBuf);
  } catch (_) {
    throw new Error('增量补丁解压失败，文件可能已损坏。');
  }
  if (patch && patch.asarSha512 && sha512Base64(asarBuf) !== patch.asarSha512) {
    throw new Error('增量补丁校验未通过（app.asar SHA512 不匹配）。');
  }
  if (patch && patch.asarSize && asarBuf.length !== patch.asarSize) {
    throw new Error(`增量补丁大小不一致：期望 ${patch.asarSize}，实际 ${asarBuf.length}。`);
  }
  return asarBuf;
}

/** 纯 ASCII 替换器源码；中文路径通过 UTF-8 JSON 参数文件传递，避免 cmd 代码页乱码 */
const REPLACER_SCRIPT = [
  "'use strict';",
  "const fs=require('fs'),crypto=require('crypto'),cp=require('child_process');",
  "const cfg=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));",
  "const sleep=(ms)=>new Promise((r)=>setTimeout(r,ms));",
  "function alive(pid){try{process.kill(pid,0);return true;}catch(e){return e&&e.code==='EPERM';}}",
  "function sha512(p){return crypto.createHash('sha512').update(fs.readFileSync(p)).digest('base64');}",
  "(async()=>{",
  "  const deadline=Date.now()+20000;",
  "  while(alive(cfg.pid)&&Date.now()<deadline) await sleep(250);",
  "  if(alive(cfg.pid)) process.exit(3);",
  "  let backedUp=false;",
  "  try{",
  "    fs.copyFileSync(cfg.asar,cfg.backup);backedUp=true;",
  "    fs.copyFileSync(cfg.newAsar,cfg.asar);",
  "    if(cfg.asarSha512&&sha512(cfg.asar)!==cfg.asarSha512) throw new Error('sha512 mismatch after replace');",
  "    try{fs.unlinkSync(cfg.argsFile);}catch(e){}",
  "    try{fs.unlinkSync(process.argv[1]);}catch(e){}",
  "    if(cfg.exe) spawnDetached(cfg.exe);",
  "    process.exit(0);",
  "  }catch(err){",
  "    if(backedUp){try{fs.copyFileSync(cfg.backup,cfg.asar);}catch(e){}}",
  "    process.exit(4);",
  "  }",
  "})();",
  "function spawnDetached(exe){",
  "  const env=Object.assign({},process.env);delete env.ELECTRON_RUN_AS_NODE;",
  "  const child=cp.spawn(exe,[],{detached:true,stdio:'ignore',windowsHide:false,env:env});",
  "  child.on('error',()=>{});child.unref();",
  "}",
  '',
].join('\n');

/** 启动独立替换进程；调用方应在调用后尽快 app.quit() */
function applyPatch({
  newAsarPath,
  asarSha512,
  resourcesDir,
  appAsarPath,
  exePath,
  pid = process.pid,
  tempDir = '',
  spawnImpl = spawn,
  now = Date.now,
} = {}) {
  const dir = tempDir || path.join(os.tmpdir(), PATCH_TEMP_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const asar = appAsarPath || path.join(resourcesDir || '', 'app.asar');
  const backup = `${asar}.bak`;
  const scriptPath = path.join(dir, `apply-${pid}-${now()}.js`);
  const argsPath = path.join(dir, `args-${pid}-${now()}.json`);
  const cfg = {
    pid,
    asar,
    backup,
    newAsar: newAsarPath,
    asarSha512: asarSha512 || '',
    exe: exePath || '',
    argsFile: argsPath,
    tempDir: dir,
  };
  fs.writeFileSync(scriptPath, REPLACER_SCRIPT, 'ascii');
  fs.writeFileSync(argsPath, JSON.stringify(cfg), 'utf8');
  const child = spawnImpl(process.execPath, [scriptPath, argsPath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  if (child && typeof child.unref === 'function') child.unref();
  return { scriptPath, argsPath, cfg, child };
}

module.exports = {
  PATCH_YML_NAME,
  PATCH_TEMP_DIR,
  computeDepsSignature,
  compareVersions,
  readPatchYml,
  probeInstallDir,
  isPatchApplicable,
  inflateAndVerifyPatch,
  REPLACER_SCRIPT,
  applyPatch,
  sha512Base64,
};
