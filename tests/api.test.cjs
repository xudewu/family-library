'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer, makeFakeFetch, jsonResponse } = require('./helpers.cjs');
const { todayStr, addDays } = require('../server/db.cjs');

const today = todayStr();

async function setupFamily(s) {
  await s.post('/api/onboarding', { familyName: '小家', readerName: '阿明' });
  const r2 = await s.post('/api/readers', { name: '小雅', relation: '女儿', color: '#2F6B5E', emoji: '✨', yearly_goal: 20 });
  return { reader1: 1, reader2: r2.data.item.id };
}

test('引导、读者与图书 CRUD、封面与重复 ISBN', async () => {
  const s = await startTestServer();
  try {
    let ov = await s.get('/api/overview');
    assert.equal(ov.data.onboarded, false);
    assert.equal(ov.data.readers.length, 0);

    const onb = await s.post('/api/onboarding', { familyName: '小家', readerName: '阿明' });
    assert.equal(onb.status, 200);
    assert.equal(onb.data.reader.name, '阿明');

    ov = await s.get('/api/overview');
    assert.equal(ov.data.onboarded, true);
    assert.equal(ov.data.familyName, '小家');
    assert.equal(ov.data.readers.length, 1);

    const badReader = await s.post('/api/readers', { name: '   ' });
    assert.equal(badReader.status, 400);
    const r2 = await s.post('/api/readers', { name: '小雅', relation: '女儿', color: '#2F6B5E', emoji: '✨', yearly_goal: 20 });
    assert.equal(r2.status, 201);
    assert.equal(r2.data.item.name, '小雅');
    const upd = await s.put(`/api/readers/${r2.data.item.id}`, { name: '小雅同学', yearly_goal: 25 });
    assert.equal(upd.data.item.name, '小雅同学');
    assert.equal(upd.data.item.yearly_goal, 25);

    // 手动录入：只填书名也能保存，自动生成封面
    const manual = await s.post('/api/books', { title: '无封面之书', authors: '佚名', tags: '随笔, 自印' });
    assert.equal(manual.status, 201);
    assert.equal(manual.data.item.tags.length, 2);
    const svg = await fetch(`${s.base}/api/books/${manual.data.item.id}/cover`);
    assert.equal(svg.status, 200);
    assert.match(svg.headers.get('content-type'), /image\/svg\+xml/);
    assert.match(await svg.text(), /无封面之书/);

    // 带 ISBN 与远程封面：下载到本地
    const meta = await s.post('/api/books', {
      title: '活着', authors: '余华', isbn: '978-7-5063-6543-7', publisher: '作家出版社', pages: 191,
      category: '文学', tags: ['经典', '中国文学'], cover_url: 'https://neodb.social/m/book/cover.jpg', source: 'neodb',
    });
    assert.equal(meta.status, 201);
    assert.equal(meta.data.item.isbn, '9787506365437');
    assert.match(meta.data.item.cover_file, /^cover-.*\.jpg$/);
    const cover = await fetch(`${s.base}/api/books/${meta.data.item.id}/cover`);
    assert.equal(cover.headers.get('content-type'), 'image/jpeg');
    assert.ok((await cover.arrayBuffer()).byteLength >= 500);

    const dup = await s.post('/api/books', { title: '活着（重复）', isbn: '9787506365437' });
    assert.equal(dup.status, 409);
    assert.equal(dup.data.code, 'DUPLICATE_ISBN');
    const badIsbn = await s.post('/api/books', { title: '坏书号', isbn: '9787506365438' });
    assert.equal(badIsbn.status, 400);
    assert.equal(badIsbn.data.code, 'INVALID_ISBN');
    const noTitle = await s.post('/api/books', { authors: '某人' });
    assert.equal(noTitle.status, 400);

    // 编辑：改名、标签、上传封面（1x1 PNG）、移除封面
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==';
    const edited = await s.put(`/api/books/${manual.data.item.id}`, { title: '有封面之书', location: '书房', tags: '小说、随笔', cover_data: png });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.item.title, '有封面之书');
    assert.equal(edited.data.item.location, '书房');
    assert.deepEqual(edited.data.item.tags, ['小说', '随笔']);
    assert.match(edited.data.item.cover_file, /\.png$/);
    const removed = await s.put(`/api/books/${manual.data.item.id}`, { remove_cover: true });
    assert.equal(removed.data.item.cover_file, '');
    assert.equal(removed.data.item.cover_url, '');

    const list = await s.get('/api/books?query=' + encodeURIComponent('封面'));
    assert.equal(list.data.total, 1);
    const facets = await s.get('/api/books');
    assert.equal(facets.data.total, 2);
    assert.ok(facets.data.facets.categories.includes('文学'));
    const unread = await s.get('/api/books?status=unread');
    assert.equal(unread.data.total, 2);

    // 图书详情与删除
    const detail = await s.get(`/api/books/${meta.data.item.id}`);
    assert.equal(detail.data.item.title, '活着');
    assert.deepEqual(detail.data.item.readings, []);
    const del = await s.del(`/api/books/${manual.data.item.id}`);
    assert.equal(del.data.ok, true);
    assert.equal((await s.get(`/api/books/${manual.data.item.id}`)).status, 404);
    assert.equal((await s.get('/api/books/99999')).status, 404);
    assert.equal((await s.get('/api/nope')).status, 404);
  } finally { await s.close(); }
});

test('元数据查询接口、已存在标记与更新元数据', async () => {
  const s = await startTestServer();
  try {
    await setupFamily(s);
    const lookup = await s.get('/api/metadata/isbn/978-7-5063-6543-7');
    assert.equal(lookup.status, 200);
    assert.equal(lookup.data.found, true);
    assert.equal(lookup.data.book.publisher, '作家出版社');
    assert.equal(lookup.data.existingBookId, null);

    const bad = await s.get('/api/metadata/isbn/123');
    assert.equal(bad.status, 400);

    const search = await s.get('/api/metadata/search?q=' + encodeURIComponent('活着'));
    assert.ok(search.data.results.length >= 1);
    assert.equal(search.data.results[0].existingBookId, null);

    // 手动先建一本只有 ISBN 的书，再刷新元数据
    const created = await s.post('/api/books', { title: '活着（待补全）', isbn: '9787506365437' });
    assert.equal(created.status, 201);
    const id = created.data.item.id;
    const again = await s.get('/api/metadata/isbn/9787506365437');
    assert.equal(again.data.existingBookId, id);
    const search2 = await s.get('/api/metadata/search?q=' + encodeURIComponent('活着'));
    assert.equal(search2.data.results[0].existingBookId, id);

    const refreshed = await s.post(`/api/books/${id}/refresh-metadata`);
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.data.item.publisher, '作家出版社');
    assert.equal(refreshed.data.item.pages, 191);
    assert.equal(refreshed.data.item.binding, '平装');
    assert.equal(refreshed.data.item.category, '文学');
    assert.equal(refreshed.data.item.external_rating, 9.2);
    assert.equal(refreshed.data.item.source, 'neodb');
    assert.match(refreshed.data.item.cover_file, /^cover-.*\.jpg$/);
    assert.ok(refreshed.data.providers.some((p) => p.status === 'ok'));

    // 无 ISBN 的书不能在线补全
    const manual = await s.post('/api/books', { title: '没有书号' });
    const r = await s.post(`/api/books/${manual.data.item.id}/refresh-metadata`);
    assert.equal(r.status, 400);

    // 所有来源都查不到时返回 404 与来源状态
    const s2 = await startTestServer({
      fetchImpl: makeFakeFetch({
        'neodb.social/api/catalog/search': async () => jsonResponse({ data: [] }),
        'openlibrary.org/api/books': async () => jsonResponse({}),
        'googleapis.com/books': async () => jsonResponse({ items: [] }),
      }),
    });
    try {
      await s2.post('/api/books', { title: '查不到的书', isbn: '9780306406157' });
      const r2 = await s2.post('/api/books/1/refresh-metadata');
      assert.equal(r2.status, 404);
      assert.equal(r2.data.providers.length, 4);
    } finally { await s2.close(); }
  } finally { await s.close(); }
});

test('阅读记录、场次、进度自动读完、重读计数与阅读分析', async () => {
  const s = await startTestServer();
  try {
    const { reader1, reader2 } = await setupFamily(s);
    const bookA = (await s.post('/api/books', { title: '活着', authors: '余华', pages: 300, category: '文学' })).data.item;
    const bookB = (await s.post('/api/books', { title: '三体', authors: '刘慈欣', pages: 200, category: '科幻' })).data.item;

    // 开始阅读 A
    const r1 = await s.post('/api/readings', { book_id: bookA.id, reader_id: reader1, started_at: addDays(today, -3) });
    assert.equal(r1.status, 201);
    assert.equal(r1.data.item.status, 'reading');
    const conflict = await s.post('/api/readings', { book_id: bookA.id, reader_id: reader1 });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.code, 'ACTIVE_READING_EXISTS');
    assert.equal(conflict.data.existingReadingId, r1.data.item.id);

    // 场次 1：30 分钟读到 60 页（20%），带笔记与摘抄
    const sess1 = await s.post(`/api/readings/${r1.data.item.id}/sessions`, { date: addDays(today, -2), start_time: '21:30', minutes: 30, to_page: 60, note: '开头很好', quote: '金句一' });
    assert.equal(sess1.status, 201);
    assert.equal(sess1.data.item.progress, 20);
    assert.equal(sess1.data.item.current_page, 60);
    assert.equal(sess1.data.item.session_count, 1);
    assert.equal(sess1.data.item.total_minutes, 30);
    assert.equal(sess1.data.item.sessions[0].pages_read, 60);
    assert.equal(sess1.data.item.notes_count, 1);

    // 场次 2：45 分钟读到 150 页（50%）
    const sess2 = await s.post(`/api/readings/${r1.data.item.id}/sessions`, { date: addDays(today, -1), start_time: '22:10', minutes: 45, to_page: 150, note: '渐入佳境' });
    assert.equal(sess2.data.item.progress, 50);
    assert.equal(sess2.data.item.total_minutes, 75);
    assert.equal(sess2.data.item.session_count, 2);
    assert.equal(sess2.data.item.notes_count, 2);
    assert.equal(sess2.data.item.sessions[0].pages_read, 90);

    // 场次 3：进度 100% 自动标记读完
    const sess3 = await s.post(`/api/readings/${r1.data.item.id}/sessions`, { date: today, start_time: '20:00', minutes: 30, progress: 100 });
    assert.equal(sess3.data.item.status, 'finished');
    assert.equal(sess3.data.item.finished_at, today);
    assert.equal(sess3.data.item.progress, 100);
    assert.equal(sess3.data.item.current_page, 300);
    assert.equal(sess3.data.item.total_minutes, 105);

    // 校验场次参数
    const badMin = await s.post(`/api/readings/${r1.data.item.id}/sessions`, { minutes: 0 });
    assert.equal(badMin.status, 400);
    const badDate = await s.post(`/api/readings/${r1.data.item.id}/sessions`, { minutes: 10, date: '2026-02-31' });
    assert.equal(badDate.status, 400); // 非法日期拒绝写入，不再静默篡改日期

    // B：阿明读到 50%；再删除场次验证进度回退
    const rB = (await s.post('/api/readings', { book_id: bookB.id, reader_id: reader1, started_at: addDays(today, -1) })).data.item;
    const sB = await s.post(`/api/readings/${rB.id}/sessions`, { date: today, start_time: '09:15', minutes: 20, to_page: 100, note: '黑暗森林之前' });
    assert.equal(sB.data.item.progress, 50);
    const sid = sB.data.item.sessions[0].id;
    const edited = await s.put(`/api/sessions/${sid}`, { minutes: 35, note: '改过的笔记' });
    assert.equal(edited.data.item.total_minutes, 35);
    assert.equal(edited.data.item.sessions[0].note, '改过的笔记');
    const removed = await s.del(`/api/sessions/${sid}`);
    assert.equal(removed.data.item.progress, 0);
    assert.equal(removed.data.item.session_count, 0);

    // 小雅也开始读 A（第二次阅读），读完 1/3
    const r2 = (await s.post('/api/readings', { book_id: bookA.id, reader_id: reader2, started_at: addDays(today, -2) })).data.item;
    await s.post(`/api/readings/${r2.id}/sessions`, { date: addDays(today, -1), start_time: '13:20', minutes: 20, to_page: 100 });

    // 书目上的阅读次数
    const detailA = (await s.get(`/api/books/${bookA.id}`)).data.item;
    assert.equal(detailA.reading_count, 2);
    assert.equal(detailA.finished_count, 1);
    assert.equal(detailA.status, 'reading');
    assert.equal(detailA.readings.length, 2);
    const detailB = (await s.get(`/api/books/${bookB.id}`)).data.item;
    assert.equal(detailB.reading_count, 1);
    assert.equal(detailB.status, 'reading');

    // 笔记
    const notes = await s.get('/api/notes');
    assert.equal(notes.data.total, 2);
    assert.ok(notes.data.items.some((n) => n.quote === '金句一' && n.reader.name === '阿明'));
    const notesFiltered = await s.get(`/api/notes?readerId=${reader2}`);
    assert.equal(notesFiltered.data.total, 0);

    // 分析：仅阿明，近 10 天
    const a1 = await s.get(`/api/analytics?readerId=${reader1}&from=${addDays(today, -9)}&to=${today}`);
    assert.equal(a1.status, 200);
    assert.equal(a1.data.metrics.totalMinutes, 105);
    assert.equal(a1.data.metrics.totalSessions, 3);
    assert.equal(a1.data.metrics.finishedCount, 1);
    assert.equal(a1.data.metrics.notesCount, 2);
    assert.equal(a1.data.metrics.distinctBooks, 2);
    assert.equal(a1.data.heatmap.length, 140);
    assert.equal(a1.data.topBooks.find((b) => b.book_id === bookA.id).reading_count, 1);
    assert.equal(a1.data.topBooks.find((b) => b.book_id === bookA.id).finished_count, 1);
    assert.equal(a1.data.timeOfDay.find((b) => b.key === 'evening').minutes, 60);
    assert.equal(a1.data.timeOfDay.find((b) => b.key === 'night').minutes, 45);
    assert.ok(a1.data.insights.length >= 3);
    assert.ok(a1.data.insights.some((i) => /偏爱晚上阅读/.test(i.title)));
    assert.ok(a1.data.goal);
    assert.equal(a1.data.range.reader.id, reader1);

    // 分析：全家，A 被读 2 次
    const all = await s.get(`/api/analytics?from=${addDays(today, -9)}&to=${today}`);
    assert.equal(all.data.metrics.totalMinutes, 125);
    assert.equal(all.data.metrics.finishedCount, 1);
    const topA = all.data.topBooks.find((b) => b.book_id === bookA.id);
    assert.equal(topA.reading_count, 2);
    assert.equal(topA.finished_count, 1);
    assert.equal(topA.readers.length, 2);
    assert.equal(all.data.readerBreakdown.length, 2);
    assert.equal(all.data.readerBreakdown[0].id, reader1);

    // 重读：读完后再开一次阅读 → reading_count 增加
    const reread = await s.post('/api/readings', { book_id: bookA.id, reader_id: reader1, started_at: today });
    assert.equal(reread.status, 201);
    assert.equal((await s.get(`/api/books/${bookA.id}`)).data.item.reading_count, 3);

    // 重新打开已读完的阅读
    const reopen = await s.put(`/api/readings/${r1.data.item.id}`, { status: 'reading' });
    assert.equal(reopen.data.item.status, 'reading');
    assert.equal(reopen.data.item.finished_at, null);
    assert.ok(reopen.data.item.progress < 100);
    const badRating = await s.put(`/api/readings/${r1.data.item.id}`, { rating: 9 });
    assert.equal(badRating.status, 400);
    const rated = await s.put(`/api/readings/${r1.data.item.id}`, { rating: 5, status: 'finished', finished_at: today });
    assert.equal(rated.data.item.rating, 5);
    assert.equal(rated.data.item.progress, 100);
    assert.equal(rated.data.item.finished_at, today);

    // 删除一次阅读，场次级联
    const del = await s.del(`/api/readings/${r2.id}`);
    assert.equal(del.data.ok, true);
    assert.equal((await s.get(`/api/readings/${r2.id}`)).status, 404);
    assert.equal((await s.get(`/api/books/${bookA.id}`)).data.item.reading_count, 2);

    // 空时间段分析
    const empty = await s.get(`/api/analytics?from=2000-01-01&to=2000-01-31`);
    assert.equal(empty.data.metrics.totalMinutes, 0);
    assert.match(empty.data.insights[0].title, /还没有阅读记录/);

    // 非法范围
    assert.equal((await s.get('/api/analytics?from=2026-12-31&to=2026-12-01')).status, 400);
    assert.equal((await s.get('/api/analytics?readerId=999')).status, 404);
    assert.equal((await s.get('/api/analytics?range=30d')).status, 200);
  } finally { await s.close(); }
});

test('CSV 导入导出、备份恢复、示例数据与清空', async () => {
  const s = await startTestServer();
  try {
    await setupFamily(s);
    await s.post('/api/books', { title: '我自己的书', authors: '我', category: '文学', location: '书房' });
    await s.post('/api/books', { title: '活着', authors: '余华', isbn: '9787506365437' });

    // 模板与导出
    const tpl = await s.get('/api/export/books-template.csv');
    assert.equal(tpl.status, 200);
    assert.match(tpl.headers.get('content-type'), /text\/csv/);
    assert.match(tpl.data, /书名,副标题,作者/);
    assert.match(tpl.data, /活着（示例行/);

    // 导入 CSV
    const csv = [
      '书名,副标题,作者,译者,ISBN,出版社,出版日期,页数,价格,装帧,丛书,语言,分类,位置,标签,简介,封面链接',
      '新书一,副题,作者甲,,9780306406157,测试社,2020,210,CNY 45,平装,丛书甲,中文,文学,书房,"标签1,标签2",一本测试书,',
      '重复书,作者乙,,,9787506365437,测试社,2012,191,,平装,,中文,文学,客厅,,重复书号,',
      '无 ISBN 的书,,作者丙,,,测试社,2021,120,,平装,,中文,随笔,卧室,,没有书号,',
      '坏书号,作者丁,,,9787506365438,测试社,2021,100,,平装,,中文,文学,书房,,书号错误,',
      ',,,,,,,,,,,,,,,,',
    ].join('\r\n');
    const imp = await s.post('/api/import/books', { csv });
    assert.equal(imp.status, 200);
    assert.equal(imp.data.imported, 2);
    assert.equal(imp.data.skipped, 1);
    assert.equal(imp.data.failed, 1);
    assert.equal(imp.data.errors.length, 1);
    assert.match(imp.data.errors[0], /第 5 行/);

    const books = (await s.get('/api/books')).data;
    assert.equal(books.total, 4);
    const newBook = books.items.find((b) => b.title === '新书一');
    assert.equal(newBook.isbn, '9780306406157');
    assert.equal(newBook.pages, 210);
    assert.deepEqual(newBook.tags, ['标签1', '标签2']);
    assert.equal(newBook.source, 'import');
    assert.ok(books.items.some((b) => b.title === '无 ISBN 的书'));

    // 导出 CSV 包含阅读统计列
    const exported = await s.get('/api/export/books.csv');
    assert.match(exported.data, /阅读次数,读完次数,累计阅读分钟/);
    assert.match(exported.data, /新书一/);
    assert.match(exported.data, /我自己的书/);

    // 备份 → 改动 → 恢复
    const backup = (await s.get('/api/export/backup')).data;
    assert.equal(backup.app, 'family-shelf');
    assert.equal(backup.books.length, 4);
    assert.equal(backup.readers.length, 2);
    await s.post('/api/books', { title: '备份之后加的书' });
    await s.del(`/api/readers/${backup.readers[1].id}`);
    assert.equal((await s.get('/api/books')).data.total, 5);
    const restore = await s.post('/api/import/backup', { data: backup });
    assert.equal(restore.status, 200);
    assert.equal(restore.data.books, 4);
    assert.equal(restore.data.readers, 2);
    assert.equal((await s.get('/api/books')).data.total, 4);
    assert.equal((await s.get('/api/readers')).data.items.length, 2);
    assert.equal((await s.get('/api/overview')).data.familyName, '小家');
    const badBackup = await s.post('/api/import/backup', { data: { app: 'other' } });
    assert.equal(badBackup.status, 400);

    // 示例数据：添加 9 本书 + 4 位读者；清空只删示例数据
    const demo = await s.post('/api/demo/load');
    assert.equal(demo.data.books, 9);
    assert.equal(demo.data.readers, 4);
    assert.equal(demo.data.readings, 25);
    assert.equal(demo.data.sessions, 160);
    const ov = (await s.get('/api/overview')).data;
    assert.equal(ov.stats.books, 13);
    assert.equal(ov.stats.readers, 6);
    assert.equal(ov.demoLoaded, true);
    assert.equal(ov.familyName, '小家', '已有自己的书房时，载入示例数据不应覆盖书房名称');
    assert.ok(ov.currentlyReading.length > 0);
    assert.ok(ov.recentNotes.length > 0);
    assert.ok(ov.featuredBooks[0].reading_count >= 3);

    const clear = await s.post('/api/demo/clear');
    assert.equal(clear.data.ok, true);
    assert.equal(clear.data.remaining > 0, true);
    const after = (await s.get('/api/overview')).data;
    assert.equal(after.stats.books, 4);
    assert.equal(after.stats.readers, 2);
    assert.equal(after.demoLoaded, false);

    // 设置与清空全部数据
    assert.equal((await s.put('/api/settings', { familyName: '新名字' })).data.familyName, '新名字');
    assert.equal((await s.put('/api/settings', { familyName: '  ' })).status, 400);
    assert.equal((await s.post('/api/data/reset', { confirm: 'no' })).status, 400);
    const reset = await s.post('/api/data/reset', { confirm: 'RESET' });
    assert.equal(reset.data.ok, true);
    const empty = (await s.get('/api/overview')).data;
    assert.equal(empty.onboarded, false);
    assert.equal(empty.stats.books, 0);
    assert.equal(empty.stats.readers, 0);

    // 移除最后一位读者会让书房回到引导状态
    await s.post('/api/onboarding', { familyName: '临时', readerName: '甲' });
    const rid = (await s.get('/api/readers')).data.items[0].id;
    await s.del(`/api/readers/${rid}`);
    assert.equal((await s.get('/api/overview')).data.onboarded, false);
  } finally { await s.close(); }
});

test('示例数据自带完整分析结果', async () => {
  const s = await startTestServer({ demo: true });
  try {
    const ov = (await s.get('/api/overview')).data;
    assert.equal(ov.familyName, '书香之家');
    assert.equal(ov.stats.books, 9);
    assert.equal(ov.stats.readers, 4);
    assert.equal(ov.stats.readingNow, 9);
    assert.equal(ov.stats.finishedTotal, 15);
    assert.equal(ov.stats.notesCount, 39);
    assert.equal(ov.currentlyReading.length, 9);
    const a = (await s.get('/api/analytics?range=30d')).data;
    assert.equal(a.range.days, 30);
    assert.ok(a.metrics.totalMinutes > 1500);
    assert.ok(a.metrics.finishedCount >= 8);
    assert.ok(a.topBooks.length === 9);
    assert.ok(a.insights.length >= 5);
    assert.equal(a.heatmap.length, 140);
    assert.ok(a.heatmap.some((d) => d.minutes > 0));
    assert.equal(a.categories[0].category, '文学');
    const kid = (await s.get('/api/analytics?readerId=3&range=30d')).data;
    assert.equal(kid.range.reader.name, '小满');
    assert.ok(kid.metrics.totalMinutes > 300);
    assert.ok(kid.insights.some((i) => /偏爱晚上阅读/.test(i.title)));
    // 近 90 天时按周聚合数据存在
    const a90 = (await s.get('/api/analytics?range=90d')).data;
    assert.ok(a90.weekly.length >= 12);
    assert.ok(a90.monthly.length >= 3);
  } finally { await s.close(); }
});
