'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { lookupByISBN, searchBooks, downloadCover, mergeResults, isChineseISBN, guessCategory } = require('../server/metadata.cjs');
const { makeFakeFetch, NEO_DB_BOOK, GOOGLE_BOOK, OL_BOOK, jsonResponse } = require('./helpers.cjs');

test('中文 ISBN 优先合并 NeoDB 字段，并保留其他来源补充', async () => {
  const result = await lookupByISBN('978-7-5063-6543-7', { fetchImpl: makeFakeFetch(), timeoutMs: 500 });
  assert.equal(result.found, true);
  assert.equal(result.isbn, '9787506365437');
  assert.equal(result.isbn10, '750636543X');
  const b = result.book;
  assert.equal(b.title, '活着');
  assert.equal(b.authors, '余华');
  assert.equal(b.publisher, '作家出版社');
  assert.equal(b.published_date, '2012-08');
  assert.equal(b.pages, 191);
  assert.equal(b.binding, '平装');
  assert.equal(b.price, 'CNY 20.00');
  assert.equal(b.series, '余华作品（2012版）');
  assert.equal(b.language, '中文');
  assert.equal(b.category, '文学');
  assert.equal(b.external_rating, 9.2);
  assert.equal(b.cover_url, 'https://neodb.social/m/book/cover.jpg');
  assert.equal(b.source, 'neodb');
  assert.match(b.description, /福贵/);
  assert.deepEqual(b.extra.tags, ['文学', '小说', '中国文学', '经典', '余华']);
  assert.deepEqual(b.extra.providers.sort(), ['douban', 'google', 'neodb', 'openlibrary']);
  assert.equal(result.providers.length, 4);
  assert.ok(result.providers.every((p) => p.status === 'ok'));
});

test('英文 ISBN 优先 Google Books，并回退 Open Library', async () => {
  const fetchImpl = makeFakeFetch({
    'googleapis.com/books': async () => jsonResponse({ items: [{ id: 'g', volumeInfo: { title: 'English Book', authors: ['A'], publisher: 'Pub', pageCount: 300, industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780306406157' }], language: 'en', categories: ['Science'] } }] }),
    'openlibrary.org/api/books': async () => jsonResponse({}),
    'neodb.social/api/catalog/search': async () => jsonResponse({ data: [] }),
  });
  const result = await lookupByISBN('9780306406157', { fetchImpl, timeoutMs: 500 });
  assert.equal(result.found, true);
  assert.equal(result.book.title, 'English Book');
  assert.equal(result.book.language, '英文');
  assert.equal(result.book.source, 'google');
  assert.equal(isChineseISBN('9780306406157'), false);
  assert.equal(isChineseISBN('9787506365437'), true);
});

test('三个来源都没有时返回 found=false 与各来源状态', async () => {
  const fetchImpl = makeFakeFetch({
    'neodb.social/api/catalog/search': async () => jsonResponse({ data: [] }),
    'openlibrary.org/api/books': async () => jsonResponse({}),
    'googleapis.com/books': async () => jsonResponse({ items: [] }),
  });
  const result = await lookupByISBN('9780306406157', { fetchImpl, timeoutMs: 500 });
  assert.equal(result.found, false);
  assert.equal(result.book, null);
  assert.ok(result.providers.every((p) => p.status === 'notfound' || p.status === 'empty'));
});

test('单个来源超时 / 配额用尽不影响其他来源', async () => {
  const fetchImpl = makeFakeFetch({
    'neodb.social/api/catalog/search': async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); },
    'googleapis.com/books': async () => jsonResponse({ error: { code: 429, message: 'quota' } }, 429),
    'openlibrary.org/api/books': async () => jsonResponse({ 'ISBN:9787506365437': OL_BOOK }),
    'book.douban.com': async () => new Response('not found', { status: 404 }),
  });
  const result = await lookupByISBN('9787506365437', { fetchImpl, timeoutMs: 500 });
  assert.equal(result.found, true);
  assert.equal(result.book.title, 'Huozhe');
  assert.equal(result.book.authors, 'Yu Hua');
  const byId = Object.fromEntries(result.providers.map((p) => [p.id, p.status]));
  assert.equal(byId.neodb, 'timeout');
  assert.equal(byId.google, 'quota');
  assert.equal(byId.openlibrary, 'ok');
  assert.equal(byId.douban, 'notfound');
});

test('非法 ISBN 抛出 INVALID_ISBN', async () => {
  await assert.rejects(() => lookupByISBN('9787506365438', { fetchImpl: makeFakeFetch() }), (err) => err.code === 'INVALID_ISBN' && err.status === 400);
});

test('书名搜索跨来源去重并限制数量', async () => {
  const result = await searchBooks('活着', { fetchImpl: makeFakeFetch(), timeoutMs: 500 });
  assert.ok(result.results.length >= 1);
  const isbns = result.results.map((r) => r.isbn).filter(Boolean);
  assert.equal(new Set(isbns).size, isbns.length, '同一 ISBN 只应出现一次');
  assert.equal(result.results[0].source, 'douban');
  assert.equal(result.providers.length, 4);
});

test('mergeResults 优先顺序与空值填充', () => {
  const merged = mergeResults([
    { source: 'openlibrary', title: 'OL', authors: '', publisher: 'OL Pub', pages: 100, extra: { a: 1 } },
    { source: 'neodb', title: 'Neo', authors: '作者', publisher: '', pages: null, extra: { b: 2 } },
  ], ['neodb', 'openlibrary']);
  assert.equal(merged.title, 'Neo');
  assert.equal(merged.publisher, 'OL Pub');
  assert.equal(merged.pages, 100);
  assert.deepEqual(merged.extra, { b: 2, a: 1, providers: ['neodb', 'openlibrary'] });
});

test('guessCategory 根据标签推断类别', () => {
  assert.equal(guessCategory(['科幻', '小说']), '科幻');
  assert.equal(guessCategory(['儿童文学']), '儿童');
  assert.equal(guessCategory(['计算机', '人工智能']), '技术');
  assert.equal(guessCategory(['随笔'], '其他'), '其他');
});

test('downloadCover 保存图片并拒绝内网 / 非图片', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-cover-'));
  const file = await downloadCover('https://example.com/cover.jpg', dir, 'test', { fetchImpl: makeFakeFetch(), timeoutMs: 500 });
  assert.ok(file && fs.existsSync(path.join(dir, file)));
  assert.ok(fs.statSync(path.join(dir, file)).size >= 500);
  const blocked = await downloadCover('http://127.0.0.1/cover.jpg', dir, 'test', { fetchImpl: makeFakeFetch(), timeoutMs: 500 });
  assert.equal(blocked, null);
  const badType = await downloadCover('https://example.com/cover.jpg', dir, 'test', {
    fetchImpl: async () => new Response('not an image', { status: 200, headers: { 'content-type': 'text/html' } }), timeoutMs: 500,
  });
  assert.equal(badType, null);
});

test('豆瓣读书：境外来源全部超时时仍能查到中文 ISBN 完整书目，并快速返回', async () => {
  const timeout = async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); };
  const fetchImpl = makeFakeFetch({
    'neodb.social/api/catalog/search': timeout,
    'openlibrary.org/api/books': timeout,
    'googleapis.com/books': timeout,
  });
  const t0 = Date.now();
  const result = await lookupByISBN('9787506365437', { fetchImpl, timeoutMs: 3000, graceMs: 40 });
  const elapsed = Date.now() - t0;
  assert.equal(result.found, true);
  assert.equal(result.book.title, '活着');
  assert.equal(result.book.authors, '余华');
  assert.equal(result.book.publisher, '作家出版社');
  assert.equal(result.book.published_date, '2012-8');
  assert.equal(result.book.pages, 191);
  assert.equal(result.book.binding, '平装');
  assert.equal(result.book.price, 'CNY 20.00');
  assert.equal(result.book.series, '余华作品（2012版）');
  assert.equal(result.book.isbn, '9787506365437');
  assert.equal(result.book.source, 'douban');
  assert.match(result.book.description, /福贵/);
  assert.equal(result.book.cover_url, 'https://img3.doubanio.com/view/subject/l/public/s9999999.jpg');
  assert.equal(result.book.external_rating, 9.2);
  assert.ok(elapsed < 1200, `应快速返回，实际 ${elapsed}ms`);
  const byId = Object.fromEntries(result.providers.map((p) => [p.id, p.status]));
  assert.equal(byId.douban, 'ok');
  assert.equal(byId.neodb, 'timeout');
});

test('豆瓣读书：书名搜索在境外来源超时时仍返回带 ISBN 与出版社的结果', async () => {
  const timeout = async () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); };
  const fetchImpl = makeFakeFetch({
    'neodb.social/api/catalog/search': timeout,
    'openlibrary.org/search.json': timeout,
    'googleapis.com/books': timeout,
  });
  const t0 = Date.now();
  const result = await searchBooks('活着', { fetchImpl, timeoutMs: 3000, graceMs: 40 });
  const elapsed = Date.now() - t0;
  assert.ok(result.results.length >= 1);
  assert.equal(result.results[0].title, '活着');
  assert.equal(result.results[0].authors, '余华');
  assert.equal(result.results[0].isbn, '9787506365437');
  assert.equal(result.results[0].publisher, '作家出版社');
  assert.equal(result.results[0].source, 'douban');
  assert.equal(result.providers.length, 4);
  assert.ok(elapsed < 1200, `应快速返回，实际 ${elapsed}ms`);
});

test('来源熔断：超时来源在冷却期内被跳过，不再拖慢后续查询', async () => {
  let neodbCalls = 0;
  const timeout = async (url) => {
    if (String(url).includes('neodb.social')) neodbCalls += 1;
    throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
  };
  const fetchImpl = makeFakeFetch({
    'neodb.social/api/catalog/search': timeout,
    'openlibrary.org/api/books': timeout,
    'googleapis.com/books': timeout,
  });
  const first = await lookupByISBN('9787506365437', { fetchImpl, timeoutMs: 3000, graceMs: 30 });
  assert.equal(first.found, true);
  assert.equal(neodbCalls, 1);
  const t0 = Date.now();
  const second = await lookupByISBN('9787506365437', { fetchImpl, timeoutMs: 3000, graceMs: 30 });
  assert.equal(second.found, true);
  assert.equal(neodbCalls, 1, '冷却期内不应再次请求不可达来源');
  const byId = Object.fromEntries(second.providers.map((p) => [p.id, p.status]));
  assert.equal(byId.neodb, 'skipped');
  assert.ok(Date.now() - t0 < 500, '第二次查询应直接跳过不可达来源');
});

test('downloadCover 下载豆瓣封面时携带 book.douban.com Referer', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-cover-db-'));
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, headers: init && init.headers });
    const referer = init && init.headers && init.headers.Referer;
    if (referer === 'https://book.douban.com/') {
      return new Response(Buffer.alloc(800, 0xcd), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    return new Response('forbidden', { status: 418 });
  };
  const file = await downloadCover('https://img3.doubanio.com/view/subject/l/public/s9999999.jpg', dir, 'db', { fetchImpl, timeoutMs: 500 });
  assert.ok(file && fs.existsSync(path.join(dir, file)));
  assert.ok(seen.some((x) => x.headers && x.headers.Referer === 'https://book.douban.com/'));
});
