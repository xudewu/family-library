'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, makeFakeFetch } = require('./helpers.cjs');
const { inferAuthorHints } = require('../server/metadata.cjs');

const LOCAL_HDR = { 'x-test-local': '1' };
const isLoopbackFn = (req) => req.get('x-test-local') === '1';

test('手机扫码查重、深度书目字段与作者国家/年代补全', async (t) => {
  const s = await startTestServer({ isLoopbackFn });
  t.after(() => s.close());

  // 本机可读取手机录入配置
  const cfg = await s.get('/api/mobile/config', LOCAL_HDR);
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.enabled, true);
  assert.match(cfg.data.pairCode, /^\d{6}$/);
  assert.ok(Array.isArray(cfg.data.lanIps));

  // 作者提示库
  const hint = await s.get('/api/metadata/author-hint?name=' + encodeURIComponent('余华 / 村上春树'), LOCAL_HDR);
  assert.equal(hint.status, 200);
  assert.equal(hint.data.author_country, '中国 / 日本');
  assert.equal(hint.data.author_era, '当代');
  assert.ok(hint.data.countries.includes('中国'));
  assert.ok(hint.data.eras.includes('当代'));
  assert.deepEqual(inferAuthorHints('鲁迅'), { author_country: '中国', author_era: '近现代', author_birth: '1881', author_death: '1936' });

  // ISBN 查重：非法 / 未收录
  const bad = await s.get('/api/books/check-isbn?isbn=12345', LOCAL_HDR);
  assert.equal(bad.status, 400);
  const miss = await s.get('/api/books/check-isbn?isbn=9787506365437', LOCAL_HDR);
  assert.equal(miss.status, 200);
  assert.equal(miss.data.exists, false);
  assert.equal(miss.data.isbn, '9787506365437');

  // 元数据查询自动补全作者国家/年代（余华 → 中国 / 当代 / 1960）
  const meta = await s.get('/api/metadata/isbn/9787506365437', LOCAL_HDR);
  assert.equal(meta.status, 200);
  assert.equal(meta.data.found, true);
  assert.equal(meta.data.book.author_country, '中国');
  assert.equal(meta.data.book.author_era, '当代');
  assert.equal(meta.data.book.author_birth, '1960');
  assert.equal(meta.data.book.series, '余华作品（2012版）');
  assert.equal(meta.data.book.orig_title, '');

  // 带全部深度字段入库
  const created = await s.post('/api/books', {
    isbn: '9787506365437', title: '活着', subtitle: '余华作品', orig_title: 'To Live',
    authors: '余华', author_country: '中国', author_era: '当代', author_birth: '1960', author_death: '',
    translators: '', publisher: '作家出版社', published_date: '2012-08', series: '余华作品（2012版）', series_no: '第 1 册',
    notes: '女儿高二时买的第一本长篇', shelf_state: 'shelf',
  }, LOCAL_HDR);
  assert.equal(created.status, 201);
  const b = created.data.item;
  assert.equal(b.orig_title, 'To Live');
  assert.equal(b.author_country, '中国');
  assert.equal(b.author_era, '当代');
  assert.equal(b.series_no, '第 1 册');
  assert.equal(b.notes, '女儿高二时买的第一本长篇');

  // 查重：已收录（含 ISBN-10 与带连字符写法）
  const hit = await s.get('/api/books/check-isbn?isbn=' + encodeURIComponent('ISBN 978-7-5063-6543-7'), LOCAL_HDR);
  assert.equal(hit.status, 200);
  assert.equal(hit.data.exists, true);
  assert.equal(hit.data.book.id, b.id);
  assert.equal(hit.data.book.title, '活着');
  assert.equal(hit.data.book.authors, '余华');
  assert.equal(hit.data.book.shelf_state_label, '在架藏书');
  assert.equal(hit.data.book.reading_count, 0);

  // CSV 导出与备份往返都保留深度字段
  const csv = await s.get('/api/export/books.csv', LOCAL_HDR);
  assert.equal(csv.status, 200);
  assert.match(csv.data, /作者国家/);
  assert.match(csv.data, /系列序号/);
  assert.match(csv.data, /To Live/);
  const backup = await s.get('/api/export/backup', LOCAL_HDR);
  assert.equal(backup.data.version, 3);
  assert.equal(backup.data.books[0].author_country, '中国');
  await s.post('/api/data/reset', { confirm: 'RESET' }, LOCAL_HDR);
  await s.post('/api/import/backup', { data: backup.data }, LOCAL_HDR);
  const restored = await s.get('/api/books/check-isbn?isbn=9787506365437', LOCAL_HDR);
  assert.equal(restored.data.exists, true);
  const full = await s.get(`/api/books/${b.id}`, LOCAL_HDR);
  assert.equal(full.data.item.series_no, '第 1 册');
  assert.equal(full.data.item.orig_title, 'To Live');
  assert.equal(full.data.item.notes, '女儿高二时买的第一本长篇');
});

test('局域网手机访问鉴权与接口白名单', async (t) => {
  const s = await startTestServer({ isLoopbackFn });
  t.after(() => s.close());
  const cfg = (await s.get('/api/mobile/config', LOCAL_HDR)).data;
  const code = cfg.pairCode;
  const PHONE = { 'x-pair-code': code };

  // 配对接口
  const pairBad = await s.post('/api/mobile/pair', { code: '000000' });
  assert.equal(pairBad.status, 401);
  assert.equal(pairBad.data.code, 'PAIR_REQUIRED');
  const pairOk = await s.post('/api/mobile/pair', { code });
  assert.equal(pairOk.status, 200);
  assert.equal(pairOk.data.ok, true);

  // 未配对 / 错码访问业务接口 → 401
  assert.equal((await s.get('/api/books/check-isbn?isbn=9787506365437')).status, 401);
  assert.equal((await s.get('/api/books/check-isbn?isbn=9787506365437', { 'x-pair-code': '999999' })).status, 401);

  // 正确配对码可查重、查元数据、录入、查看图书
  assert.equal((await s.get('/api/books/check-isbn?isbn=9787506365437', PHONE)).status, 200);
  assert.equal((await s.get('/api/metadata/isbn/9787506365437', PHONE)).status, 200);
  assert.equal((await s.get('/api/metadata/author-hint?name=' + encodeURIComponent('余华'), PHONE)).status, 200);
  const added = await s.post('/api/books', { isbn: '9787506365437', title: '活着', authors: '余华', author_country: '中国' }, PHONE);
  assert.equal(added.status, 201);
  assert.equal((await s.get(`/api/books/${added.data.item.id}`, PHONE)).status, 200);
  assert.equal((await s.get(`/api/books/${added.data.item.id}/cover`, PHONE)).status, 200);
  assert.equal((await s.put(`/api/books/${added.data.item.id}`, { notes: '手机补录' }, PHONE)).status, 200);

  // 白名单之外：配置、删除、备份、重置一律拒绝
  assert.equal((await s.get('/api/mobile/config', PHONE)).status, 403);
  assert.equal((await s.post('/api/mobile/config', { enabled: false }, PHONE)).status, 403);
  assert.equal((await s.del(`/api/books/${added.data.item.id}`, PHONE)).status, 403);
  assert.equal((await s.get('/api/export/backup', PHONE)).status, 403);
  assert.equal((await s.post('/api/data/reset', { confirm: 'RESET' }, PHONE)).status, 403);

  // 关闭手机录入后局域网请求被拒；重新生成配对码后旧码失效
  assert.equal((await s.post('/api/mobile/config', { enabled: false }, LOCAL_HDR)).status, 200);
  assert.equal((await s.get('/api/books/check-isbn?isbn=9787506365437', PHONE)).data.code, 'MOBILE_DISABLED');
  await s.post('/api/mobile/config', { enabled: true, regenerateCode: true }, LOCAL_HDR);
  const newCode = (await s.get('/api/mobile/config', LOCAL_HDR)).data.pairCode;
  assert.notEqual(newCode, code);
  assert.equal((await s.get('/api/books/check-isbn?isbn=9787506365437', PHONE)).status, 401);
  assert.equal((await s.get('/api/books/check-isbn?isbn=9787506365437', { 'x-pair-code': newCode })).status, 200);
});
