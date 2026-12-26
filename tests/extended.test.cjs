'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers.cjs');
const { todayStr, addDays } = require('../server/db.cjs');

const today = todayStr();

test('v1.1 购藏档案、书架状态、阅读方式与读后感闭环', async () => {
  const s = await startTestServer();
  try {
    await s.post('/api/onboarding', { familyName: '测试之家', readerName: '妈妈' });
    const kidRes = await s.post('/api/readers', { name: '小禾', relation: '女儿', birth_year: 2017, yearly_goal: 20 });
    const momId = 1;
    const kidId = kidRes.data.item.id;

    // 想读清单不计入在架藏书，但计入 wishlistCount
    const wish = (await s.post('/api/books', { title: '种草的书', shelf_state: 'wishlist', list_price: 50, purchase_price: 30 })).data.item;
    const b1 = (await s.post('/api/books', {
      title: '夏洛的网', authors: 'E.B.怀特', pages: 300, word_count: '19.5万字', published_date: '2014-08',
      list_price: 100, purchase_price: 65, purchase_date: addDays(today, -5), purchase_channel: '当当网', copy_count: 2, age_min: 8, age_max: 12,
    })).data.item;
    assert.equal(b1.word_count, 195000);
    assert.equal(b1.purchase_discount, 6.5);

    let ov = (await s.get('/api/overview')).data;
    assert.equal(ov.stats.books, 1);
    assert.equal(ov.stats.wishlistCount, 1);

    const cs = (await s.get('/api/collection/stats')).data;
    assert.equal(cs.summary.ownedCount, 1);
    assert.equal(cs.summary.copiesTotal, 2);
    assert.equal(cs.summary.cnySpent, 65);
    assert.equal(cs.summary.cnyList, 100);
    assert.equal(cs.summary.discount, 6.5);
    assert.ok(cs.channels.some((c) => c.name === '当当网'));
    assert.ok(cs.completeness.length >= 8);

    // 想读清单筛选与书架状态转换
    const wl = (await s.get('/api/books?shelfState=wishlist')).data;
    assert.equal(wl.total, 1);
    assert.equal(wl.items[0].id, wish.id);
    await s.put(`/api/books/${wish.id}`, { shelf_state: 'shelf' });
    assert.equal((await s.get('/api/books?shelfState=shelf')).data.total, 2);

    // 开始阅读进度 100% 自动读完
    const r100 = (await s.post('/api/readings', { book_id: b1.id, reader_id: momId, progress: 100 })).data.item;
    assert.equal(r100.status, 'finished');
    assert.equal(r100.progress, 100);
    assert.equal(r100.finished_at, today);

    // 给小禾记一次亲子共读，并给家长记一次个人阅读
    const rKid = (await s.post('/api/readings', { book_id: b1.id, reader_id: kidId, started_at: addDays(today, -10), progress: 20 })).data.item;
    const sess = await s.post(`/api/readings/${rKid.id}/sessions`, {
      date: addDays(today, -9), start_time: '20:30', minutes: 40, to_page: 90, mode: 'together', partner_reader_id: momId, note: '一起读的第三到五章',
    });
    assert.equal(sess.status, 201);
    assert.equal(sess.data.item.sessions[0].mode, 'together');
    assert.equal(sess.data.item.sessions[0].partner.name, '妈妈');
    assert.equal(sess.data.item.progress, 30); // 90/300

    // 读后感直接写入 reading.review，不需要硬造 1 分钟场次；进入 /notes 且不会误删场次
    await s.put(`/api/readings/${r100.id}`, { review: '读完心里暖暖的，关于友谊与承诺。', rating: 5 });
    const notes = (await s.get('/api/notes')).data;
    const reviewNote = notes.items.find((n) => n.kind === 'review');
    assert.ok(reviewNote, '读后感应出现在笔记流中');
    assert.equal(reviewNote.uid, `r-${r100.id}`);
    assert.ok(!notes.items.some((n) => n.kind !== 'review' && n.note === '读完心里暖暖的，关于友谊与承诺。'));
    const reviewsOnly = (await s.get('/api/notes?type=review')).data;
    assert.equal(reviewsOnly.total, 1);

    // 暂停的书籍派生状态为 paused，不是 reading
    await s.put(`/api/readings/${rKid.id}`, { status: 'paused' });
    const b1After = (await s.get(`/api/books/${b1.id}`)).data.item;
    assert.equal(b1After.status, 'paused');
    await s.put(`/api/readings/${rKid.id}`, { status: 'reading' });

    // 停滞提醒：把开始日期与唯一场次改到 20 天前
    s.db.prepare('UPDATE readings SET started_at = ? WHERE id = ?').run(addDays(today, -20), rKid.id);
    s.db.prepare('UPDATE sessions SET date = ? WHERE reading_id = ?').run(addDays(today, -20), rKid.id);
    const anKid = (await s.get(`/api/analytics?readerId=${kidId}&range=30d`)).data;
    assert.ok(anKid.stalledReadings.some((x) => x.reading_id === rKid.id && x.days_idle >= 20));
    assert.equal(anKid.metrics.companionMinutes, 40);
    assert.equal((await s.get(`/api/analytics?readerId=${momId}&range=30d`)).data.metrics.partnerAccompanyMinutes, 40);
    assert.ok(anKid.metrics.estimatedWords > 0);

    const jMom = (await s.get(`/api/journey?readerId=${momId}`)).data;
    assert.ok(jMom.summary.companion_minutes >= 40, '家长作为共读搭档的陪伴时长');
    assert.equal(jMom.summary.reviews_count, 1);

    // CSV 导出含阅读方式列
    const csv = (await s.get('/api/export/sessions.csv')).data;
    assert.match(csv, /阅读方式,共读搭档/);
    assert.match(csv, /亲子共读,妈妈/);
  } finally { await s.close(); }
});

test('v1.1 读书计划、周期目标、里程碑、复盘 upsert 与备份 v2 往返', async () => {
  const s = await startTestServer();
  try {
    await s.post('/api/onboarding', { familyName: '计划之家', readerName: '阿哲' });
    const b = (await s.post('/api/books', { title: '人类简史', pages: 440, word_count: 360000 })).data.item;
    await s.post('/api/readings', { book_id: b.id, reader_id: 1, progress: 25 });
    await s.post('/api/readings', { book_id: b.id, reader_id: 1, minutes: 1 }).catch(() => {});

    // 限期计划：自动捕获 25% 基线，目标页数只算剩余 75%
    const plan = (await s.post('/api/plans', {
      kind: 'plan', book_id: b.id, reader_id: 1, start_date: addDays(today, -2), end_date: addDays(today, 18),
    })).data.item;
    assert.equal(plan.kind, 'plan');
    assert.equal(plan.base_progress, 25);
    assert.equal(plan.target_pages, 330);
    assert.ok(plan.daily_pages_needed > 0);
    assert.ok(['behind', 'on_track'].includes(plan.pace));

    // 逾期计划
    const overdue = (await s.post('/api/plans', {
      kind: 'plan', book_id: b.id, start_date: addDays(today, -30), end_date: addDays(today, -10), target_pages: 300,
    })).data.item;
    assert.equal(overdue.pace, 'overdue');
    assert.ok(overdue.overdue_days >= 10);

    // 待读队列
    const queue = (await s.post('/api/plans', { kind: 'queue', book_id: b.id, reader_id: 1, priority: 1 })).data.item;
    assert.equal(queue.pace, 'queue');

    // 周期目标校验与统计
    assert.equal((await s.post('/api/plans', { kind: 'goal', start_date: addDays(today, -7), end_date: today })).status, 400);
    const goal = (await s.post('/api/plans', {
      kind: 'goal', reader_id: 1, start_date: addDays(today, -7), end_date: today, target_minutes: 100, target_days: 2,
    })).data.item;
    assert.equal(goal.sub_goals.length, 2);

    const planUpd = await s.put(`/api/plans/${plan.id}`, { note: '睡前读 20 页' });
    assert.equal(planUpd.data.item.note, '睡前读 20 页');

    // 里程碑
    assert.equal((await s.post('/api/milestones', { reader_id: 1, title: '未来', date: addDays(today, 2) })).status, 400);
    const ms = (await s.post('/api/milestones', { reader_id: 1, book_id: b.id, title: '第一次独立读完史学著作', category: 'independent', date: today })).data.item;
    assert.equal(ms.category, 'independent');
    assert.equal((await s.put(`/api/milestones/${ms.id}`, { note: '全程自己读，做了批注' })).data.item.note, '全程自己读，做了批注');

    // 复盘 upsert（含全家复盘 reader_id=null）
    const r1 = await s.post('/api/reviews', { start_date: addDays(today, -6), end_date: today, reader_id: 1, summary: '第一周总结', highlights: '坚持了 5 天' });
    const r2 = await s.post('/api/reviews', { start_date: addDays(today, -6), end_date: today, reader_id: 1, summary: '第一周总结（修订）', next_goal: '下周 300 分钟' });
    assert.equal(r1.data.item.id, r2.data.item.id);
    assert.equal(r2.data.updated, true);
    const allRev = await s.post('/api/reviews', { start_date: addDays(today, -6), end_date: today, reader_id: null, summary: '全家本周复盘' });
    assert.equal(allRev.data.updated, false);
    assert.equal((await s.get('/api/reviews')).data.items.length, 2);
    assert.equal((await s.get('/api/reviews?readerId=1')).data.items.length, 1);

    // 备份 v2 包含计划、里程碑、复盘和设置；恢复后完整还原
    await s.put('/api/settings', { familyName: '计划之家改' });
    const backup = (await s.get('/api/export/backup')).data;
    assert.equal(backup.version, 2);
    assert.ok(Array.isArray(backup.plans) && backup.plans.length >= 4);
    assert.ok(Array.isArray(backup.milestones) && backup.milestones.length === 1);
    assert.ok(Array.isArray(backup.reviews) && backup.reviews.length === 2);

    await s.post('/api/data/reset', { confirm: 'RESET' });
    assert.equal((await s.get('/api/plans')).data.items.length, 0);

    const restore = await s.post('/api/import/backup', { data: backup });
    assert.equal(restore.status, 200, JSON.stringify(restore.data));
    assert.equal((await s.get('/api/plans')).data.items.length, backup.plans.length);
    assert.equal((await s.get('/api/milestones')).data.items.length, 1);
    assert.equal((await s.get('/api/reviews')).data.items.length, 2);
    assert.equal((await s.get('/api/overview')).data.familyName, '计划之家改');
  } finally { await s.close(); }
});
