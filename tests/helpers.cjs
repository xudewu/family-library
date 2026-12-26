'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** 构造一个带可控 fetch 的测试用应用，返回请求助手。 */
async function startTestServer({ fetchImpl, demo = false, isLoopbackFn, customRequest } = {}) {
  const { createApp } = require('../server/app.cjs');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-shelf-test-'));
  const fakeFetch = fetchImpl || makeFakeFetch();
  const { app, db } = createApp({
    dataDir,
    coversDir: path.join(dataDir, 'covers'),
    distDir: path.join(dataDir, 'no-dist'),
    fetchImpl: fakeFetch,
    metadataTimeoutMs: 400,
    isLoopbackFn,
  });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(method, p, body, headers = {}) {
    const opts = { method, headers: { ...headers } };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(`${base}${p}`, opts);
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }

  if (demo) await request('POST', '/api/demo/load', {});

  return {
    base, dataDir, db, server,
    get: (p, h) => request('GET', p, undefined, h),
    post: (p, b = {}, h) => request('POST', p, b, h),
    put: (p, b = {}, h) => request('PUT', p, b, h),
    del: (p, h) => request('DELETE', p, undefined, h),
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => {
        try { app.locals.backupManager?.close(); } catch { /* ignore */ }
        try { db.close(); } catch { /* ignore */ }
        resolve();
      });
    }),
  };
}

const NEO_DB_BOOK = {
  id: 'https://neodb.social/book/abc123', uuid: 'abc123', type: 'Edition', category: 'book',
  display_title: '活着', title: '活着', subtitle: null, orig_title: '',
  author: ['余华'], translator: [], publisher: ['作家出版社'], pub_house: '作家出版社',
  release_date: '2012-08', pub_year: 2012, pages: '191', binding: '平装', price: 'CNY 20.00',
  series: '余华作品（2012版）', language: ['zh'], isbn: '9787506365437',
  description: '《活着》讲述了农村人福贵悲惨的人生遭遇。这是一段用于测试的足够长的简介文本，确保合并逻辑会优先采用中文来源的描述内容。',
  cover_image_url: 'https://neodb.social/m/book/cover.jpg', rating: 9.2, rating_count: 1017,
  tags: ['文学', '小说', '中国文学', '经典', '余华'],
  contents: '自序\n正文',
};

const OL_BOOK = {
  title: 'Huozhe', authors: [{ name: 'Yu Hua' }], publishers: [{ name: 'People Literature Press' }],
  publish_places: [{ name: 'Beijing' }], publish_date: '2012', number_of_pages: 191,
  subjects: [{ name: 'Chinese fiction' }, { name: 'Fiction' }],
  cover: { large: 'https://covers.openlibrary.org/b/id/123-L.jpg' }, key: '/books/OL123M', identifiers: { isbn_10: ['7506365437'] },
};

const GOOGLE_BOOK = {
  id: 'google-vol-1',
  volumeInfo: {
    title: '活着', authors: ['余华'], publisher: '作家出版社', publishedDate: '2012-08', pageCount: 191,
    description: 'Google Books description for the same book, shorter.', categories: ['Fiction'], language: 'zh',
    industryIdentifiers: [{ type: 'ISBN_13', identifier: '9787506365437' }, { type: 'ISBN_10', identifier: '7506365437' }],
    imageLinks: { thumbnail: 'http://books.google.com/books/content?id=google-vol-1&zoom=1' },
    averageRating: 4.5, ratingsCount: 20, infoLink: 'https://books.google.com/books?id=google-vol-1',
  },
};

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

/** 模拟三个书目来源的网络行为，可按 URL 关键字定制。 */
function makeFakeFetch(overrides = {}) {
  return async function fakeFetch(url, init) {
    const u = String(url);
    for (const [key, handler] of Object.entries(overrides)) {
      if (u.includes(key)) return handler(url, init);
    }
    if (u.includes('neodb.social/api/catalog/search')) {
      const q = decodeURIComponent(new URL(u).searchParams.get('query') || '');
      if (q === '9787506365437' || q.includes('活着')) return jsonResponse({ data: [NEO_DB_BOOK], count: 1, pages: 1 });
      return jsonResponse({ data: [], count: 0, pages: 0 });
    }
    if (u.includes('openlibrary.org/api/books')) {
      if (u.includes('9787506365437')) return jsonResponse({ 'ISBN:9787506365437': OL_BOOK });
      return jsonResponse({});
    }
    if (u.includes('openlibrary.org/search.json')) {
      const q = decodeURIComponent(new URL(u).searchParams.get('q') || '');
      if (q.includes('活着')) return jsonResponse({ docs: [{ key: '/works/OL1W', title: '活着', author_name: ['余华'], first_publish_year: 2012, publisher: ['作家出版社'], isbn: ['9787506365437'], cover_i: 123 }] });
      return jsonResponse({ docs: [] });
    }
    if (u.includes('googleapis.com/books')) {
      const q = decodeURIComponent(new URL(u).searchParams.get('q') || '');
      if (q.includes('9787506365437') || q.includes('活着')) return jsonResponse({ items: [GOOGLE_BOOK] });
      return jsonResponse({ items: [] });
    }
    if (/\.(jpg|jpeg|png|webp)/i.test(u) && !u.includes('googleapis') && !u.includes('openlibrary.org/api') && !u.includes('neodb.social/api') && !u.includes('openlibrary.org/search')) {
      const buf = Buffer.alloc(800, 0xab);
      return new Response(buf, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    return jsonResponse({ error: 'unexpected url' }, 404);
  };
}

module.exports = { startTestServer, makeFakeFetch, NEO_DB_BOOK, OL_BOOK, GOOGLE_BOOK, jsonResponse };
