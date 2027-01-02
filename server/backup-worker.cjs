'use strict';

/**
 * 后台备份 Worker：以只读连接打开 SQLite（WAL 模式支持并发只读快照），
 * 生成完整 v4 JSON 备份并原子写盘。主线程在写请求关键路径上零阻塞。
 */
const fs = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { exportBackup } = require('./backup-payload.cjs');

const { dbPath, full, tmp, reason } = workerData;
try {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let payload;
  try {
    payload = exportBackup(db);
  } finally {
    db.close();
  }
  payload.backupReason = reason || '数据变更后自动备份';
  fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
  fs.renameSync(tmp, full);
  parentPort.postMessage({ ok: true, size: fs.statSync(full).size });
} catch (err) {
  try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
  parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
}
