'use strict';

/**
 * 及时自动备份与数据安全：
 * - 每次数据变更后防抖合并，及时写出完整 JSON 快照到 dataDir/backups/auto-*.json
 *   （高频自动备份在后台 Worker 线程完成序列化与写盘，主线程零阻塞）
 * - 删除图书 / 清空 / 恢复等高危操作前同步立即写 before-*.json 保护快照
 *   （不受自动备份开关影响，且必须早于删除执行，保证快照包含被删数据）
 * - 自动轮转仅清理超额的自动备份（单文件 unlink，保留保护快照）
 * - 文件名严格白名单，杜绝路径穿越；原子写入（先写 .tmp 再 rename）
 */

const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { getSetting, setSetting } = require('./db.cjs');
const { exportBackup } = require('./backup-payload.cjs');

const BACKUP_DIR = 'backups';
const AUTO_KEEP_DEFAULT = 30;
const BEFORE_KEEP_DEFAULT = 10;
const DEBOUNCE_MS = 700;

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function safeName(name) {
  return /^(auto|before|manual)-\d{8}-\d{6}-\d{3}\.json$/.test(String(name || '')) ? String(name) : null;
}

function createBackupManager({ db, dataDir, restorePayload }) {
  const dir = path.join(dataDir, BACKUP_DIR);
  const dbPath = path.join(dataDir, 'library.db');
  fs.mkdirSync(dir, { recursive: true });
  let timer = null;
  let pendingReason = '';
  let lastProtectedAt = 0;
  let closed = false;
  const workers = new Set();

  function enabled() {
    return getSetting(db, 'auto_backup_enabled', '1') !== '0';
  }

  function keepCount() {
    const n = Number(getSetting(db, 'auto_backup_keep', String(AUTO_KEEP_DEFAULT)));
    return Number.isFinite(n) && n >= 1 && n <= 200 ? Math.round(n) : AUTO_KEEP_DEFAULT;
  }

  function list() {
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      if (!safeName(name)) continue;
      let full;
      try { full = path.join(dir, name); } catch { continue; }
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      const kind = name.slice(0, name.indexOf('-'));
      const digits = name.slice(kind.length + 1, -5).replace(/\D/g, '');
      const createdAt = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)} ${digits.slice(8, 10)}:${digits.slice(10, 12)}:${digits.slice(12, 14)}`;
      out.push({ name, kind, createdAt, size: st.size, mtime: st.mtimeMs });
    }
    out.sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
    return out;
  }

  function prune(kind, keep) {
    const items = list().filter((x) => x.kind === kind);
    for (const item of items.slice(keep)) {
      try { fs.unlinkSync(path.join(dir, item.name)); } catch { /* ignore */ }
    }
  }

  function afterWrite(kind) {
    if (kind === 'auto') {
      prune('auto', keepCount());
      setSetting(db, 'last_auto_backup', new Date().toISOString());
    } else if (kind === 'before') {
      prune('before', BEFORE_KEEP_DEFAULT);
    } else {
      prune('manual', 20);
    }
  }

  function writeNow(kind = 'auto', reason = '') {
    const name = `${kind}-${stamp()}.json`;
    const full = path.join(dir, name);
    const tmp = `${full}.tmp`;
    const payload = exportBackup(db);
    payload.backupReason = reason || (kind === 'before' ? '高危操作前保护快照' : '数据变更后自动备份');
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, full);
    afterWrite(kind);
    return { name, size: fs.statSync(full).size, createdAt: new Date().toISOString() };
  }

  /** 后台线程写自动备份：序列化 + 磁盘 IO 均不占用主线程。 */
  function writeAsync(reason = '') {
    const name = `auto-${stamp()}.json`;
    const full = path.join(dir, name);
    const tmp = `${full}.tmp`;
    let worker;
    try {
      worker = new Worker(path.join(__dirname, 'backup-worker.cjs'), {
        workerData: { dbPath, full, tmp, reason: reason || '数据变更后自动备份' },
      });
    } catch (err) {
      console.error('[auto-backup worker spawn]', err);
      try { writeNow('auto', reason); } catch (e) { console.error('[auto-backup]', e); }
      return null;
    }
    workers.add(worker);
    worker.on('message', (msg) => {
      workers.delete(worker);
      if (msg && msg.ok) {
        if (!closed) {
          try { afterWrite('auto'); } catch (e) { console.error('[auto-backup prune]', e); }
        }
      } else {
        console.error('[auto-backup worker]', msg && msg.error);
      }
    });
    worker.on('error', (err) => { workers.delete(worker); console.error('[auto-backup worker error]', err); });
    worker.on('exit', () => { workers.delete(worker); });
    return worker;
  }

  /** 数据变更后调用：防抖合并短时间内的连续写，及时落盘（后台线程执行）。 */
  function onWrite(reason = '') {
    if (closed || !enabled()) return;
    if (Date.now() - lastProtectedAt < 1500) return; // 紧邻的高危操作保护快照已覆盖
    pendingReason = reason || pendingReason;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const why = pendingReason;
      pendingReason = '';
      try { writeAsync(why); } catch (err) { console.error('[auto-backup]', err); }
    }, DEBOUNCE_MS);
  }

  /** 高危操作前同步立即写保护快照（不受自动备份开关影响，数据安全优先）。 */
  function beforeDangerous(reason = '高危操作前') {
    if (closed) return null;
    lastProtectedAt = Date.now();
    if (timer) { clearTimeout(timer); timer = null; pendingReason = ''; }
    try {
      return writeNow('before', reason);
    } catch (err) {
      console.error('[before-backup]', err);
      return null;
    }
  }

  function getPath(name) {
    const safe = safeName(name);
    return safe ? path.join(dir, safe) : null;
  }

  function remove(name) {
    const full = getPath(name);
    if (!full || !fs.existsSync(full)) return false;
    fs.unlinkSync(full);
    return true;
  }

  function restore(name) {
    const full = getPath(name);
    if (!full || !fs.existsSync(full)) { const e = new Error('备份文件不存在'); e.status = 404; throw e; }
    const payload = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (!payload || payload.app !== 'family-shelf' || !Array.isArray(payload.books) || !Array.isArray(payload.readers)) {
      const e = new Error('备份文件已损坏或格式不正确，已阻止恢复'); e.status = 400; throw e;
    }
    beforeDangerous('恢复备份前保护快照');
    return restorePayload(payload);
  }

  function status() {
    const all = list();
    return {
      enabled: enabled(),
      keep: keepCount(),
      lastAutoBackup: getSetting(db, 'last_auto_backup', '') || null,
      autoCount: all.filter((x) => x.kind === 'auto').length,
      beforeCount: all.filter((x) => x.kind === 'before').length,
      manualCount: all.filter((x) => x.kind === 'manual').length,
      dir,
      backups: all,
    };
  }

  /** 关闭前同步补写尚未落盘的自动备份，并终止在途 Worker，避免最后一次变更丢失。 */
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    const needFlush = enabled() && (pendingReason || workers.size > 0);
    for (const w of workers) { try { w.terminate(); } catch { /* ignore */ } }
    workers.clear();
    if (needFlush) {
      try { writeNow('auto', pendingReason || '关闭前补写自动备份'); } catch (err) { console.error('[auto-backup flush]', err); }
    }
    pendingReason = '';
  }

  function close() {
    flush();
    closed = true;
  }

  return { onWrite, beforeDangerous, runBackup: writeNow, list, status, getPath, remove, restore, flush, close };
}

module.exports = { createBackupManager, safeName };
