'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../server/db.cjs');
const { createMetadataCache } = require('../server/metadata-cache.cjs');

test('元数据缓存：临时网络失败不写入负缓存，旧版失败负缓存会被清理', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-mcache-'));
  const db = openDatabase(dir);
  try {
    const cache = createMetadataCache(db);
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return { isbn: '9787506365437', found: false, book: null, providers: [{ id: 'douban', status: 'timeout' }] };
    };
    await cache.resolve('9787506365437', loader);
    await cache.resolve('9787506365437', loader);
    assert.equal(calls, 2, '超时等临时失败结果不应被缓存');

    // 旧版本可能写入的「网络失败负缓存」在读取时应被清理
    db.prepare('INSERT OR REPLACE INTO metadata_cache(isbn, payload, found, fetched_at) VALUES(?,?,?,?)')
      .run('9787506365437', JSON.stringify({ isbn: '9787506365437', found: false, providers: [{ id: 'neodb', status: 'timeout' }] }), 0, new Date().toISOString());
    assert.equal(cache.read('9787506365437'), null, '带临时失败的旧负缓存应被忽略并删除');

    // 各来源都明确「未收录」时才写入负缓存
    let calls2 = 0;
    const loader2 = async () => {
      calls2 += 1;
      return { isbn: '9780306406157', found: false, book: null, providers: [{ id: 'douban', status: 'notfound' }, { id: 'neodb', status: 'empty' }] };
    };
    await cache.resolve('9780306406157', loader2);
    await cache.resolve('9780306406157', loader2);
    assert.equal(calls2, 1, '明确未收录应命中负缓存');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
