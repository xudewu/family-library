'use strict';

/**
 * GitHub Release 更新元数据与安装包加速下载（纯 Node 标准库 + 系统 curl）。
 *
 * 国内网络实测经验：
 *  - github.com 的 Release 资产下载主机经常被重置或限速；api.github.com 通常可达；
 *  - 因此检查更新优先走 GitHub API 的 releases/latest 元数据与 assets/<id> 通道，
 *    失败时再尝试直连 github.com、公共加速镜像与用户自定义前缀；
 *  - 大文件按 HTTP Range 多段并发 + 断点续传，完成后按 latest.yml 的 sha512 校验，
 *    校验不过绝不拉起安装。
 *
 * 所有外部调用均可注入，便于单元测试。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');

const BUILTIN_MIRRORS = [
  { id: 'gh-proxy.org', label: 'gh-proxy.org', prefix: 'https://gh-proxy.org/' },
  { id: 'ghproxy.net', label: 'ghproxy.net', prefix: 'https://ghproxy.net/' },
  { id: 'gh-proxy.com', label: 'gh-proxy.com', prefix: 'https://gh-proxy.com/' },
  { id: 'ghfast.top', label: 'ghfast.top', prefix: 'https://ghfast.top/' },
  { id: 'hub.gitmirror.com', label: 'hub.gitmirror.com', prefix: 'https://hub.gitmirror.com/' },
  { id: 'mirror.ghproxy.com', label: 'mirror.ghproxy.com', prefix: 'https://mirror.ghproxy.com/' },
];

const DEFAULT_UPDATE_NET = {
  mode: 'auto', // auto | direct | mirror | custom
  mirrorId: '',
  customPrefix: '',
  proxy: '',
  insecure: false,
  concurrency: 8,
};

function normalizeUpdateNet(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const mode = ['auto', 'direct', 'mirror', 'custom'].includes(r.mode) ? r.mode : 'auto';
  const mirrorId = BUILTIN_MIRRORS.some((m) => m.id === r.mirrorId) ? r.mirrorId : '';
  let customPrefix = typeof r.customPrefix === 'string' ? r.customPrefix.trim().replace(/\/+$/, '') : '';
  if (customPrefix && !/^https?:\/\//i.test(customPrefix)) customPrefix = '';
  let proxy = typeof r.proxy === 'string' ? r.proxy.trim() : '';
  if (proxy && !/^(https?|socks5h?):\/\/[^\s]+$/i.test(proxy)) proxy = '';
  const concurrency = Math.max(1, Math.min(16, parseInt(r.concurrency, 10) || DEFAULT_UPDATE_NET.concurrency));
  return { mode, mirrorId, customPrefix, proxy, insecure: r.insecure === true, concurrency };
}

function findCurl() {
  if (process.platform === 'win32') {
    const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'curl.exe');
    if (fs.existsSync(sys)) return sys;
  }
  try {
    execFileSync('curl', ['--version'], { stdio: 'pipe', timeout: 5000 });
    return 'curl';
  } catch (_) {
    return '';
  }
}

/** 剔除宿主终端注入的失效代理变量；代理仅由更新设置里的 proxy 显式控制 */
function cleanEnv(base = process.env) {
  const env = { ...base };
  for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) {
    delete env[k];
  }
  return env;
}

function curlArgs(url, { range, proxy, insecure, headers = {}, maxTime = 60, connectTimeout = 10 } = {}) {
  const args = ['-sS', '-L', '--fail', '--connect-timeout', String(connectTimeout), '--max-time', String(maxTime)];
  if (proxy) args.push('--proxy', proxy);
  if (insecure) args.push('-k');
  if (range) args.push('-r', range);
  for (const [k, v] of Object.entries(headers || {})) args.push('-H', `${k}: ${v}`);
  args.push(url);
  return args;
}

function runCurlText(curl, args, { env, curlImpl } = {}) {
  const runner = typeof curlImpl === 'function'
    ? curlImpl
    : (cmd, argv, opts) =>
        new Promise((resolve) => {
          try {
            const p = spawn(cmd, argv, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
            let out = '';
            let err = '';
            if (p.stdout) p.stdout.on('data', (d) => (out += d.toString()));
            if (p.stderr) p.stderr.on('data', (d) => (err += d.toString()));
            p.on('error', (e) => resolve({ exitCode: -1, stdout: '', stderr: String(e.message || e) }));
            p.on('close', (code) => resolve({ exitCode: code, stdout: out, stderr: err }));
          } catch (e) {
            resolve({ exitCode: -1, stdout: '', stderr: String(e && e.message ? e.message : e) });
          }
        });
  return Promise.resolve(runner(curl, args, { env: env || cleanEnv() })).then((res) => ({
    exitCode: res?.exitCode ?? -1,
    text: res?.stdout || '',
    stderr: res?.stderr || '',
  }));
}

/** 解析 electron-builder 格式的 latest.yml */
/** 发布资产下载地址前缀；测试可通过环境变量指向本地模拟服务 */
function releaseDownloadBase(feed, version, env = process.env) {
  const override = env.FAMILY_SHELF_UPDATE_BASE_URL;
  if (override) return override.replace(/\/+$/, '');
  return `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${version}`;
}

function readLatestYml(text, feed, env = process.env) {
  const s = String(text || '');
  const vm = s.match(/^version:\s*([^\s\r\n]+)/m);
  if (!vm) return null;
  const version = vm[1].trim().replace(/^['"]|['"]$/g, '');
  const exe = /^\s*-\s*url:\s*(\S+\.exe)\s*\r?\n\s*sha512:\s*(\S+)\s*\r?\n\s*size:\s*(\d+)/im.exec(s);
  if (!exe) return null;
  const rawUrl = exe[1].trim();
  const url = /^https?:\/\//i.test(rawUrl)
    ? rawUrl
    : `${releaseDownloadBase(feed, version, env)}/${rawUrl}`;
  let fileName = rawUrl;
  try { fileName = decodeURIComponent(url.split('/').pop().split('?')[0]); } catch (_) {}
  return {
    version,
    asset: { url, fileName, sha512: exe[2].trim(), size: Number(exe[3]) },
  };
}

function applyMirrorPrefix(url, prefix) {
  const clean = String(prefix || '').trim().replace(/\/+$/, '');
  if (!clean || !/^https?:\/\//i.test(url)) return url;
  // 公共镜像普遍要求保留原始 https:// 协议：https://mirror/https://github.com/...
  return `${clean}/${url}`;
}

function mirrorById(id) {
  return BUILTIN_MIRRORS.find((m) => m.id === id) || null;
}

function apiReleaseUrl(feed, env = process.env) {
  const override = env.FAMILY_SHELF_UPDATE_API_URL;
  if (override) return override.replace(/\/+$/, '');
  return `https://api.github.com/repos/${feed.owner}/${feed.repo}/releases/latest`;
}

function apiAssetUrl(feed, assetId) {
  return `https://api.github.com/repos/${feed.owner}/${feed.repo}/releases/assets/${assetId}`;
}

/** 把 github.com 的 Release 资产地址解析为 api.github.com 资产地址 */
async function resolveApiAssetUrl(assetUrl, { curlImpl } = {}) {
  const m = String(assetUrl || '').match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/(.+)$/i);
  if (!m) return '';
  const [, owner, repo, tag, rawName] = m;
  let fileName = rawName;
  try { fileName = decodeURIComponent(rawName); } catch (_) {}
  const api = `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`;
  const curl = findCurl();
  if (!curl) return '';
  const res = await runCurlText(curl,
    curlArgs(api, { connectTimeout: 8, maxTime: 15, headers: { Accept: 'application/vnd.github+json' } }),
    { curlImpl }
  );
  if (res.exitCode !== 0 || !res.text) return '';
  try {
    const rel = JSON.parse(res.text);
    const asset = (rel.assets || []).find((a) => a.name === fileName);
    return asset ? apiAssetUrl({ owner, repo }, asset.id) : '';
  } catch (_) {
    return '';
  }
}

/** 列出当前设置下参与测速的候选通道 */
function buildCandidates(assetUrl, net, apiAssetUrlStr) {
  const cfg = normalizeUpdateNet(net);
  const list = [];
  const push = (id, label, url, headers = {}) => {
    if (url && !list.some((x) => x.id === id && x.url === url)) {
      list.push({ id, label, url, headers });
    }
  };
  const apiHeaders = { Accept: 'application/octet-stream' };
  if (cfg.mode === 'auto') {
    if (apiAssetUrlStr) push('api-asset', 'GitHub API 通道', apiAssetUrlStr, apiHeaders);
    push('direct', '直连 GitHub', assetUrl);
    for (const m of BUILTIN_MIRRORS) push(m.id, m.label, applyMirrorPrefix(assetUrl, m.prefix));
    if (cfg.customPrefix) push('custom', '自定义加速源', applyMirrorPrefix(assetUrl, cfg.customPrefix));
  } else if (cfg.mode === 'direct') {
    push('direct', '直连 GitHub', assetUrl);
  } else if (cfg.mode === 'mirror') {
    const m = mirrorById(cfg.mirrorId);
    if (m) push(m.id, m.label, applyMirrorPrefix(assetUrl, m.prefix));
    else push('direct', '直连 GitHub', assetUrl);
  } else if (cfg.mode === 'custom') {
    if (cfg.customPrefix) push('custom', '自定义加速源', applyMirrorPrefix(assetUrl, cfg.customPrefix));
    else push('direct', '直连 GitHub', assetUrl);
  }
  return list;
}

/** 对单个通道做小范围 HTTP Range 测速 */
async function probeSource(candidate, { proxy = '', insecure = false, timeoutMs = 12000, sampleBytes = 262144, curlImpl } = {}) {
  const curl = curlImpl || findCurl();
  if (!curl) return { ...candidate, ok: false, error: '找不到 curl，无法测速' };
  const out = path.join(os.tmpdir(), `fs-probe-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const start = Date.now();
  const args = curlArgs(candidate.url, {
    range: `0-${Math.max(1, sampleBytes - 1)}`,
    proxy,
    insecure,
    headers: candidate.headers,
    connectTimeout: Math.min(8, Math.floor(timeoutMs / 1000)),
    maxTime: Math.ceil(timeoutMs / 1000),
  });
  const runner = typeof curlImpl === 'function'
    ? curlImpl
    : (cmd, argv, opts) =>
        new Promise((resolve) => {
          try {
            const p = spawn(cmd, argv, { ...opts, stdio: ['ignore', 'ignore', 'pipe'] });
            let err = '';
            if (p.stderr) p.stderr.on('data', (d) => (err += d.toString()));
            p.on('error', (e) => resolve({ exitCode: -1, stderr: String(e.message || e) }));
            p.on('close', (code) => resolve({ exitCode: code, stderr: err }));
          } catch (e) {
            resolve({ exitCode: -1, stderr: String(e && e.message ? e.message : e) });
          }
        });
  try {
    const oIdx = args.length - 1;
    args.splice(oIdx, 0, '-o', out);
    const res = await runner(curl, args, { env: cleanEnv() });
    let bytes = 0;
    try { bytes = fs.statSync(out).size; } catch (_) {}
    const durationMs = Math.max(1, Date.now() - start);
    const ok = (res && res.exitCode === 0 && bytes > 1024) || bytes > 32768;
    return {
      ...candidate,
      ok,
      bytes,
      durationMs,
      speedBps: ok ? Math.round((bytes / durationMs) * 1000) : 0,
      httpCode: ok ? 206 : 0,
      error: ok ? '' : (res && res.stderr ? res.stderr.trim().split('\n').slice(-1)[0].slice(0, 160) : '连接失败或超时'),
    };
  } catch (err) {
    return { ...candidate, ok: false, error: String((err && err.message) || err), speedBps: 0, bytes: 0, durationMs: Date.now() - start };
  } finally {
    try { if (fs.existsSync(out)) fs.unlinkSync(out); } catch (_) {}
  }
}

async function selectFastestSource(candidates, opts = {}) {
  const results = await Promise.all(candidates.map((c) => probeSource(c, opts)));
  results.sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1;
    return b.speedBps - a.speedBps;
  });
  return { best: results.find((r) => r.ok) || null, results };
}

function streamCurlToFile(curl, args, targetPath, { append = false } = {}) {
  return new Promise((resolve) => {
    try {
      const child = spawn(curl, args, { env: cleanEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
      const out = fs.createWriteStream(targetPath, { flags: append ? 'a' : 'w' });
      let err = '';
      if (child.stderr) child.stderr.on('data', (d) => (err += d.toString()));
      child.stdout.on('error', () => {});
      child.on('error', (e) => {
        try { out.destroy(); } catch (_) {}
        resolve({ exitCode: -1, stderr: String(e.message || e) });
      });
      child.stdout.pipe(out);
      let childDone = false;
      let streamDone = false;
      let code = -1;
      const done = () => {
        if (childDone && streamDone) resolve({ exitCode: code, stderr: err });
      };
      child.on('close', (c) => {
        code = c;
        childDone = true;
        if (c !== 0) {
          try { out.destroy(); } catch (_) {}
          streamDone = true;
        }
        done();
      });
      out.on('finish', () => {
        streamDone = true;
        done();
      });
      out.on('error', (e) => {
        err += String(e.message || e);
        streamDone = true;
        done();
      });
    } catch (e) {
      resolve({ exitCode: -1, stderr: String(e && e.message ? e.message : e) });
    }
  });
}

function partPathFor(destPath, index, partDir) {
  return path.join(partDir || path.dirname(destPath), `${path.basename(destPath)}.part${index}`);
}

async function mergeParts(partFiles, destPath) {
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(destPath, { flags: 'w' });
    let i = 0;
    const next = () => {
      if (i >= partFiles.length) {
        out.end();
        return;
      }
      const p = partFiles[i++];
      const inp = fs.createReadStream(p);
      inp.on('error', reject);
      inp.on('end', next);
      inp.pipe(out, { end: false });
    };
    out.on('error', reject);
    out.on('finish', resolve);
    next();
  });
  for (const p of partFiles) {
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (_) {}
  }
}

function sha512Base64(filePath) {
  return crypto.createHash('sha512').update(fs.readFileSync(filePath)).digest('base64');
}

/**
 * 通过 GitHub API 读取最新 Release 元数据（含更新说明、发布时间和资产清单）。
 * 返回 { release, assets } 或 null。
 */
async function fetchApiRelease(feed, { curlImpl } = {}) {
  const curl = findCurl();
  if (!curl || !feed?.owner || !feed?.repo) return null;
  const res = await runCurlText(curl,
    curlArgs(apiReleaseUrl(feed), { connectTimeout: 8, maxTime: 20, headers: { Accept: 'application/vnd.github+json' } }),
    { curlImpl }
  );
  if (res.exitCode !== 0 || !res.text) return null;
  try {
    const rel = JSON.parse(res.text);
    if (!rel || !rel.tag_name) return null;
    return { release: rel, assets: Array.isArray(rel.assets) ? rel.assets : [] };
  } catch (_) {
    return null;
  }
}

/** 通过 GitHub API 资产通道读取文本（latest.yml / patch.yml） */
async function fetchApiAssetText(feed, assetName, { curlImpl, assets } = {}) {
  const list = assets || (await fetchApiRelease(feed, { curlImpl }))?.assets || [];
  const asset = list.find((a) => a && a.name === assetName);
  if (!asset) return '';
  const curl = findCurl();
  if (!curl) return '';
  const assetUrl = process.env.FAMILY_SHELF_UPDATE_API_URL
    ? (asset.browser_download_url || apiAssetUrl(feed, asset.id))
    : apiAssetUrl(feed, asset.id);
  const res = await runCurlText(curl,
    curlArgs(assetUrl, {
      connectTimeout: 8,
      maxTime: 20,
      headers: { Accept: 'application/octet-stream' },
    }),
    { curlImpl }
  );
  return res.exitCode === 0 ? res.text : '';
}

/** 通过候选通道拉取指定发布元数据文件（latest.yml / patch.yml） */
async function fetchReleaseYml({ feed, net = DEFAULT_UPDATE_NET, curlImpl, fileName = 'latest.yml', parser = readLatestYml } = {}) {
  const cfg = normalizeUpdateNet(net);
  const curl = curlImpl || findCurl();
  if (!curl) return null;
  const ymlUrl = `https://github.com/${feed.owner}/${feed.repo}/releases/latest/download/${fileName}`;
  const urls = [ymlUrl];
  if (cfg.mode === 'mirror') {
    const m = mirrorById(cfg.mirrorId);
    if (m) urls.unshift(applyMirrorPrefix(ymlUrl, m.prefix));
  } else if (cfg.mode === 'custom' && cfg.customPrefix) {
    urls.unshift(applyMirrorPrefix(ymlUrl, cfg.customPrefix));
  } else if (cfg.mode === 'auto') {
    for (const m of BUILTIN_MIRRORS.slice(0, 3)) urls.push(applyMirrorPrefix(ymlUrl, m.prefix));
    if (cfg.customPrefix) urls.push(applyMirrorPrefix(ymlUrl, cfg.customPrefix));
  }
  for (const u of urls) {
    const res = await runCurlText(curl, curlArgs(u, { proxy: cfg.proxy, insecure: cfg.insecure, connectTimeout: 8, maxTime: 20 }), { curlImpl });
    const info = res.exitCode === 0 ? parser(res.text, feed) : null;
    if (info) return { ...info, sourceUrl: u, channel: u === ymlUrl ? '直连 GitHub' : '加速镜像' };
  }
  return null;
}

/** 检查最新版本：优先 GitHub API，再回退直连/镜像 latest.yml */
async function fetchLatestRelease({ feed, net = DEFAULT_UPDATE_NET, curlImpl } = {}) {
  const cfg = normalizeUpdateNet(net);
  let apiData = null;
  if (cfg.mode === 'auto' || cfg.mode === 'direct') {
    apiData = await fetchApiRelease(feed, { curlImpl });
  }
  if (apiData) {
    const apiAsset = apiData.assets.find((a) => a && a.name === 'latest.yml');
    const apiYmlText = apiAsset ? await fetchApiAssetText(feed, 'latest.yml', { curlImpl, assets: apiData.assets }) : '';
    const info = apiYmlText ? readLatestYml(apiYmlText, feed) : null;
    if (info) {
      const exeAsset = apiData.assets.find((a) => a && a.name === info.asset.fileName);
      const assetUrl = exeAsset?.browser_download_url || info.asset.url;
      return {
        ...info,
        asset: { ...info.asset, url: assetUrl, apiAssetUrl: exeAsset ? apiAssetUrl(feed, exeAsset.id) : '' },
        notes: String(apiData.release.body || '').slice(0, 4000),
        publishedAt: apiData.release.published_at || '',
        sourceUrl: apiReleaseUrl(feed),
        channel: 'GitHub API',
      };
    }
  }
  return fetchReleaseYml({ feed, net, curlImpl, fileName: 'latest.yml', parser: readLatestYml });
}

/** 通过候选通道拉取增量补丁元数据 patch.yml */
async function fetchPatchYml({ feed, net = DEFAULT_UPDATE_NET, curlImpl, parser } = {}) {
  const cfg = normalizeUpdateNet(net);
  if (cfg.mode === 'auto' || cfg.mode === 'direct') {
    const apiData = await fetchApiRelease(feed, { curlImpl });
    const apiPatch = apiData?.assets.find((a) => a && a.name === 'patch.yml');
    if (apiPatch) {
      const text = await fetchApiAssetText(feed, 'patch.yml', { curlImpl, assets: apiData.assets });
      const info = parser ? parser(text) : null;
      if (info) {
        const binAsset = apiData.assets.find((a) => a && a.name === info.asset.fileName);
        return {
          ...info,
          asset: { ...info.asset, apiAssetUrl: binAsset ? apiAssetUrl(feed, binAsset.id) : '' },
          sourceUrl: apiReleaseUrl(feed),
          channel: 'GitHub API',
        };
      }
    }
  }
  return fetchReleaseYml({ feed, net, curlImpl, fileName: 'patch.yml', parser });
}

/** 多段并发下载安装包/补丁并校验 sha512 */
async function downloadAsset({
  assetUrl,
  destPath,
  size = 0,
  sha512 = '',
  net = DEFAULT_UPDATE_NET,
  candidates = null,
  onProgress = () => {},
  curlImpl,
  streamImpl,
  partDir,
  maxPartAttempts = 3,
}) {
  const cfg = normalizeUpdateNet(net);
  const curl = findCurl();
  if (!curl) throw new Error('找不到系统 curl 工具，无法下载更新包。');
  const start = Date.now();
  let source = candidates && candidates.length ? candidates[0] : { id: 'direct', label: '直连 GitHub', url: assetUrl, headers: {} };

  if (cfg.mode === 'auto' && (!candidates || candidates.length > 1)) {
    const list = candidates || [{ id: 'direct', label: '直连 GitHub', url: assetUrl, headers: {} }];
    const sel = await selectFastestSource(list, {
      proxy: cfg.proxy,
      insecure: cfg.insecure,
      curlImpl: typeof curlImpl === 'function' ? curlImpl : undefined,
    });
    if (sel.best) source = sel.best;
    else if (list.length > 1) source = list[1] || list[0];
  } else if (candidates && candidates.length) {
    source = candidates[0];
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const dir = partDir || path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true });

  const total = Number(size) > 0 ? Number(size) : 0;
  const partsCount = total > 512 * 1024 ? Math.max(1, Math.min(16, cfg.concurrency)) : 1;
  const chunk = partsCount > 1 ? Math.ceil(total / partsCount) : total;
  const ranges = [];
  if (partsCount > 1) {
    for (let i = 0; i < partsCount; i++) {
      const from = i * chunk;
      const to = Math.min(total - 1, from + chunk - 1);
      if (from <= to) ranges.push({ index: i, from, to });
    }
  } else {
    ranges.push({ index: 0, from: 0, to: total > 0 ? total - 1 : -1 });
  }

  const fileOf = (r) => partPathFor(destPath, r.index, dir);
  const expectedLen = (r) => (r.to >= 0 ? r.to - r.from + 1 : 0);
  const runner = streamImpl || ((cmd, args, target, opts) => streamCurlToFile(cmd, args, target, opts));

  const progressTimer = setInterval(() => {
    let transferred = 0;
    for (const r of ranges) {
      try { transferred += fs.statSync(fileOf(r)).size; } catch (_) {}
    }
    const elapsed = Math.max(1, Date.now() - start);
    const pct = total ? Math.min(99, Math.round((transferred / total) * 100)) : 0;
    onProgress({ percent: pct, transferred, total, bytesPerSecond: Math.round((transferred / elapsed) * 1000) });
  }, 250);
  if (progressTimer && typeof progressTimer.unref === 'function') progressTimer.unref();

  try {
    await Promise.all(
      ranges.map(async (r) => {
        const target = fileOf(r);
        for (let attempt = 1; attempt <= maxPartAttempts; attempt++) {
          let existing = 0;
          try { existing = fs.statSync(target).size; } catch (_) {}
          if (expectedLen(r) && existing >= expectedLen(r)) return;
          let range;
          if (r.to >= 0) {
            const from = r.from + existing;
            if (from > r.to) return;
            range = `${from}-${r.to}`;
          } else {
            range = existing > 0 ? `${existing}-` : null;
          }
          const args = curlArgs(source.url, {
            range,
            proxy: cfg.proxy,
            insecure: cfg.insecure,
            headers: source.headers,
            maxTime: 600,
            connectTimeout: 12,
          });
          const res = await runner(curl, args, target, { append: existing > 0 });
          const nowSize = (() => { try { return fs.statSync(target).size; } catch (_) { return 0; } })();
          const ok = res && res.exitCode === 0 && (!expectedLen(r) ? nowSize > 0 : nowSize >= existing + 1);
          if (ok && (!expectedLen(r) || nowSize >= expectedLen(r))) return;
          if (attempt === maxPartAttempts) {
            throw new Error(`下载分片 ${r.index + 1}/${ranges.length} 失败（${(res && res.stderr ? res.stderr.trim().split('\n').slice(-1)[0] : '连接中断').slice(0, 120)}）`);
          }
          await new Promise((rr) => setTimeout(rr, 600 * attempt));
        }
      })
    );
    clearInterval(progressTimer);
    await mergeParts(ranges.map(fileOf), destPath);
    const finalSize = fs.statSync(destPath).size;
    if (total && finalSize !== total) {
      throw new Error(`更新包大小不一致：期望 ${total} 字节，实际 ${finalSize} 字节，请重试。`);
    }
    if (sha512) {
      const actual = sha512Base64(destPath);
      if (actual !== sha512) {
        try { fs.unlinkSync(destPath); } catch (_) {}
        throw new Error('更新包 SHA512 校验未通过，已删除损坏文件以确保安全，请重试。');
      }
    }
    const durationMs = Math.max(1, Date.now() - start);
    onProgress({ percent: 100, transferred: finalSize, total: finalSize, bytesPerSecond: Math.round((finalSize / durationMs) * 1000) });
    return {
      ok: true,
      path: destPath,
      size: finalSize,
      sha512,
      durationMs,
      speedBps: Math.round((finalSize / durationMs) * 1000),
      source: { id: source.id, label: source.label, url: source.url },
      parts: ranges.length,
      engine: 'multi-range',
    };
  } catch (err) {
    clearInterval(progressTimer);
    throw err;
  }
}

module.exports = {
  BUILTIN_MIRRORS,
  DEFAULT_UPDATE_NET,
  normalizeUpdateNet,
  findCurl,
  cleanEnv,
  curlArgs,
  readLatestYml,
  releaseDownloadBase,
  applyMirrorPrefix,
  mirrorById,
  apiReleaseUrl,
  apiAssetUrl,
  fetchApiRelease,
  fetchApiAssetText,
  resolveApiAssetUrl,
  buildCandidates,
  probeSource,
  selectFastestSource,
  fetchReleaseYml,
  fetchLatestRelease,
  fetchPatchYml,
  downloadAsset,
  sha512Base64,
};
