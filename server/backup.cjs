'use strict';

/**
 * 及时自动备份与数据安全：
 * - 每次数据变更后防抖合并，及时写出一份完整 JSON 快照到 dataDir/backups/auto-*.json
 * - 删除图书 / 清空 / 恢复等高危操作前强制写 before-*.json 保护快照
 * - 自动轮转仅清理超额的自动备份（单文件 unlink，保留保护快照）
 * - 文件名严格白名单，杜绝路径穿越；原子写入（先写 .tmp 再 rename）
 */

const fs = require('node:fs');
const path = require('node:path');
const { getSetting, setSetting } = require('./db.cjs');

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

function createBackupManager({ db, dataDir, makePayload, restorePayload }) {
  const dir = path.join(dataDir, BACKUP_DIR);
  fs.mkdirSync(dir, { recursive: true });
  let timer = null;
  let pendingReason = '';
  let lastProtectedAt = 0;
  let closed = false;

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

  function writeNow(kind = 'auto', reason = '') {
    const name = `${kind}-${stamp()}.json`;
    const full = path.join(dir, name);
    const tmp = `${full}.tmp`;
    const payload = makePayload();
    payload.backupReason = reason || (kind === 'before' ? '高危操作前保护快照' : '数据变更后自动备份');
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, full);
    if (kind === 'auto') {
      prune('auto', keepCount());
      setSetting(db, 'last_auto_backup', new Date().toISOString());
    } else if (kind === 'before') {
      prune('before', BEFORE_KEEP_DEFAULT);
    } else {
      prune('manual', 20);
    }
    return { name, size: fs.statSync(full).size, createdAt: new Date().toISOString() };
  }

  /** 数据变更后调用：防抖合并短时间内的连续写，及时落盘 */
  function onWrite(reason = '') {
    if (closed || !enabled()) return;
    if (Date.now() - lastProtectedAt < 1500) return; // 紧邻的高危操作保护快照已覆盖
    pendingReason = reason || pendingReason;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      try { writeNow('auto', pendingReason); } catch (err) { console.error('[auto-backup]', err); }
      pendingReason = '';
    }, DEBOUNCE_MS);
  }

  /** 高危操作前立即写保护快照（不受自动备份开关影响，数据安全优先） */
  function beforeDangerous(reason = '高危操作前') {
    if (closed) return null;
    lastProtectedAt = Date.now();
    if (timer) { clearTimeout(timer); timer = null; pendingReason = ''; }
    try {
      const res = writeNow('before', reason);
      return res;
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

  /** 关闭前立即补写尚未落盘的自动备份，避免最后一次变更丢失 */
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (closed || !enabled() || !pendingReason) return;
    try { writeNow('auto', pendingReason); } catch (err) { console.error('[auto-backup]', err); }
    pendingReason = '';
  }

  function close() {
    flush();
    closed = true;
  }

  return { onWrite, beforeDangerous, runBackup: writeNow, list, status, getPath, remove, restore, flush, close };
}

module.exports = { createBackupManager, safeName };
