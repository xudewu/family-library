'use strict';

/**
 * ISBN 元数据查询缓存：
 * - 持久化到 metadata_cache 表，命中即零网络请求
 * - 正缓存 30 天、未命中负缓存 24 小时（避免反复查询收录不全的 ISBN）
 * - 同一 ISBN 的并发请求共享同一个 in-flight Promise（请求去重）
 */
const { normalizeISBN } = require('./isbn.cjs');

const POS_TTL_MS = 30 * 24 * 3600 * 1000;
const NEG_TTL_MS = 24 * 3600 * 1000;
// 网络/超时/限流等临时失败不能当作「未收录」缓存，否则一次断网会锁死后续 24 小时查询
const TRANSIENT = new Set(['timeout', 'network', 'http', 'error', 'quota', 'parse', 'skipped']);

function hasTransientFailure(result) {
  const ps = result && Array.isArray(result.providers) ? result.providers : [];
  return ps.some((p) => p && TRANSIENT.has(p.status));
}

function createMetadataCache(db) {
  const flight = new Map();
  const getStmt = db.prepare('SELECT payload, found, fetched_at FROM metadata_cache WHERE isbn = ?');
  const upsert = db.prepare('INSERT INTO metadata_cache(isbn, payload, found, fetched_at) VALUES(?,?,?,?) ON CONFLICT(isbn) DO UPDATE SET payload=excluded.payload, found=excluded.found, fetched_at=excluded.fetched_at');
  const del = db.prepare('DELETE FROM metadata_cache WHERE isbn = ?');

  function read(isbn) {
    const row = getStmt.get(isbn);
    if (!row) return null;
    const ttl = row.found ? POS_TTL_MS : NEG_TTL_MS;
    const at = Date.parse(row.fetched_at);
    if (!Number.isFinite(at) || Date.now() - at > ttl) {
      try { del.run(isbn); } catch { /* ignore */ }
      return null;
    }
    let parsed;
    try { parsed = JSON.parse(row.payload); } catch { return null; }
    // 清理旧版本写入的「网络失败负缓存」
    if (!row.found && hasTransientFailure(parsed)) {
      try { del.run(isbn); } catch { /* ignore */ }
      return null;
    }
    return parsed;
  }

  function store(isbn, result) {
    if (!result || !result.isbn) return;
    if (!result.found && hasTransientFailure(result)) return; // 临时失败不写负缓存
    try {
      upsert.run(isbn, JSON.stringify(result), result.found ? 1 : 0, new Date().toISOString());
    } catch (err) {
      console.error('[metadata-cache store]', err);
    }
  }

  /** 命中缓存直接返回；否则执行 loader，去重并发请求并写缓存。 */
  async function resolve(rawIsbn, loader) {
    const norm = normalizeISBN(rawIsbn);
    if (!norm.valid) return loader();
    const isbn = norm.isbn13;
    const cached = read(isbn);
    if (cached) return cached;
    if (flight.has(isbn)) return flight.get(isbn);
    const p = (async () => {
      const result = await loader();
      if (result && result.isbn) store(result.isbn, result);
      return result;
    })();
    flight.set(isbn, p);
    try { return await p; } finally { flight.delete(isbn); }
  }

  function clear() {
    try { db.exec('DELETE FROM metadata_cache'); } catch { /* ignore */ }
  }

  return { resolve, read, store, clear };
}

module.exports = { createMetadataCache };
