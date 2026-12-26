'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startTestServer } = require('./helpers.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('多维分类词表 + 自定义分类/字段 CRUD + 书籍挂载与筛选', async () => {
  const env = await startTestServer();
  try {
    const vocab = await env.get('/api/taxonomy');
    assert.equal(vocab.status, 200);
    assert.ok(vocab.data.categoryTree['童书与绘本'].includes('绘本'));
    assert.ok(vocab.data.genres.includes('魔幻现实主义'));
    assert.ok(vocab.data.ageBands.some((b) => b.key === '6-9'));
    assert.deepEqual(vocab.data.fieldTypes, ['text', 'number', 'date', 'select']);

    const c1 = await env.post('/api/custom-categories', { name: '亲子共读', color: '#2F6F62', description: '一起读' });
    const c2 = await env.post('/api/custom-categories', { name: '获奖好书', color: '#B4532A' });
    assert.equal(c1.status, 201);
    assert.equal(c2.status, 201);
    const dup = await env.post('/api/custom-categories', { name: '亲子共读' });
    assert.equal(dup.status, 409);

    const f1 = await env.post('/api/custom-fields', { name: '阅读场景', label: '阅读场景', type: 'select', options: '睡前,通勤,周末' });
    const f2 = await env.post('/api/custom-fields', { name: '获得年份', label: '获得年份', type: 'number' });
    assert.equal(f1.status, 201);
    assert.deepEqual(f1.data.item.options, ['睡前', '通勤', '周末']);
    assert.equal(f2.status, 201);
    const badField = await env.post('/api/custom-fields', { name: 'bad field', label: '带空格' });
    assert.equal(badField.status, 400);

    const created = await env.post('/api/books', {
      title: '猜猜我有多爱你',
      authors: '山姆·麦克布雷尼',
      category: '绘本',
      genre: '绘本',
      age_min: 3,
      age_max: 6,
      custom_category_ids: [c1.data.item.id, c2.data.item.id],
      custom_fields: { 阅读场景: '睡前', 获得年份: '2024' },
    });
    assert.equal(created.status, 201);
    const book = created.data.item;
    assert.equal(book.genre, '绘本');
    assert.equal(book.custom_category_ids.length, 2);
    assert.deepEqual(book.custom_categories.map((c) => c.name).sort(), ['亲子共读', '获奖好书']);
    assert.deepEqual(book.custom_fields, { 阅读场景: '睡前', 获得年份: '2024' });

    // 更新分类与字段值
    const updated = await env.put(`/api/books/${book.id}`, {
      custom_category_ids: [c2.data.item.id],
      custom_fields: { 阅读场景: '周末', 获得年份: '' },
    });
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.data.item.custom_category_ids, [c2.data.item.id]);
    assert.deepEqual(updated.data.item.custom_fields, { 阅读场景: '周末' });

    // 多维筛选
    const byGenre = await env.get('/api/books?genre=' + encodeURIComponent('绘本'));
    assert.equal(byGenre.data.total, 1);
    const byAge = await env.get('/api/books?ageBand=' + encodeURIComponent('3-6'));
    assert.equal(byAge.data.total, 1);
    const byAgeMismatch = await env.get('/api/books?ageBand=' + encodeURIComponent('12-15'));
    assert.equal(byAgeMismatch.data.total, 0);
    const byCat = await env.get('/api/books?customCategory=' + c2.data.item.id);
    assert.equal(byCat.data.total, 1);
    const byField = await env.get('/api/books?customField=' + encodeURIComponent('阅读场景') + '&customFieldValue=' + encodeURIComponent('周末'));
    assert.equal(byField.data.total, 1);
    const bySearch = await env.get('/api/books?query=' + encodeURIComponent('睡前'));
    assert.equal(bySearch.data.total, 0); // 已更新为周末
    const bySearch2 = await env.get('/api/books?query=' + encodeURIComponent('周末'));
    assert.equal(bySearch2.data.total, 1);

    // facet 包含自定义分类、字段与风格
    const facets = await env.get('/api/books');
    assert.ok(facets.data.facets.genres.includes('绘本'));
    assert.ok(facets.data.facets.customCategories.some((c) => c.name === '获奖好书'));
    assert.ok(facets.data.facets.customFields.some((f) => f.name === '阅读场景'));

    // 删除自定义分类/字段级联清理关联
    assert.equal((await env.del(`/api/custom-categories/${c2.data.item.id}`)).status, 200);
    assert.equal((await env.del(`/api/custom-fields/${f1.data.item.id}`)).status, 200);
    const afterDel = await env.get(`/api/books/${book.id}`);
    assert.deepEqual(afterDel.data.item.custom_category_ids, []);
    assert.deepEqual(afterDel.data.item.custom_fields, {});
  } finally {
    await env.close();
  }
});

test('CSV 导入导出与备份恢复完整保留 v4 分类与自定义字段', async () => {
  const env = await startTestServer();
  const env2 = await startTestServer();
  try {
    const c1 = await env.post('/api/custom-categories', { name: '私藏' });
    const f1 = await env.post('/api/custom-fields', { name: '赠予人', label: '赠予人', type: 'text' });
    await env.post('/api/books', {
      title: '小王子',
      authors: '圣埃克苏佩里',
      category: '外国文学',
      genre: '童话',
      custom_category_ids: [c1.data.item.id],
      custom_fields: { 赠予人: '外婆' },
    });

    const csv = await env.get('/api/export/books.csv');
    assert.equal(csv.status, 200);
    assert.ok(csv.data.includes('风格'));
    assert.ok(csv.data.includes('自定义分类'));
    assert.ok(csv.data.includes('赠予人'));
    assert.ok(csv.data.includes('童话'));
    assert.ok(csv.data.includes('私藏'));
    assert.ok(csv.data.includes('外婆'));

    // 在另一套库中先建立同名分类与字段，再导入 CSV 验证往返
    await env2.post('/api/custom-categories', { name: '私藏' });
    await env2.post('/api/custom-fields', { name: '赠予人', label: '赠予人', type: 'text' });
    const imp = await env2.post('/api/import/books', { csv: csv.data });
    assert.equal(imp.data.imported, 1);
    const imported = await env2.get('/api/books');
    assert.equal(imported.data.items[0].genre, '童话');
    assert.equal(imported.data.items[0].custom_categories[0].name, '私藏');
    assert.equal(imported.data.items[0].custom_fields['赠予人'], '外婆');

    // 完整备份恢复
    const backup = await env.get('/api/export/backup');
    assert.equal(backup.data.version, 4);
    assert.equal(backup.data.custom_categories.length, 1);
    assert.equal(backup.data.custom_fields.length, 1);
    assert.equal(backup.data.book_categories.length, 1);
    assert.equal(backup.data.book_field_values.length, 1);

    const env3 = await startTestServer();
    try {
      const restored = await env3.post('/api/import/backup', { data: backup.data });
      assert.equal(restored.status, 200);
      const b3 = await env3.get('/api/books');
      assert.equal(b3.data.items[0].genre, '童话');
      assert.equal(b3.data.items[0].custom_categories[0].name, '私藏');
      assert.equal(b3.data.items[0].custom_fields['赠予人'], '外婆');
    } finally {
      await env3.close();
    }
  } finally {
    await env.close();
    await env2.close();
  }
});

test('及时自动备份、高危操作保护快照、恢复与文件名白名单', async () => {
  const env = await startTestServer();
  try {
    const created = await env.post('/api/books', { title: '备份验证书', authors: '测试作者' });
    assert.equal(created.status, 201);
    const bookId = created.data.item.id;

    // 防抖后应生成 auto 备份（轮询等待，避免慢机器偶发超时）
    let s1 = await env.get('/api/backups');
    for (let i = 0; i < 20 && s1.data.autoCount < 1; i += 1) {
      await sleep(200);
      s1 = await env.get('/api/backups');
    }
    assert.equal(s1.status, 200);
    assert.equal(s1.data.enabled, true);
    assert.ok(s1.data.autoCount >= 1, '写操作后应及时生成自动备份');
    assert.ok(s1.data.lastAutoBackup);
    assert.ok(s1.data.backups.some((b) => b.name.startsWith('auto-')));

    // 高危删除前应生成 before 保护快照，且快照里包含即将删除的书
    const del = await env.del(`/api/books/${bookId}`);
    assert.equal(del.status, 200);
    const s2 = await env.get('/api/backups');
    assert.ok(s2.data.beforeCount >= 1, '删除前应生成保护快照');
    const before = s2.data.backups.find((b) => b.kind === 'before');
    const beforeFull = path.join(env.dataDir, 'backups', before.name);
    const beforePayload = JSON.parse(fs.readFileSync(beforeFull, 'utf8'));
    assert.equal(beforePayload.app, 'family-shelf');
    assert.ok(beforePayload.books.some((b) => b.id === bookId));

    // 从保护快照恢复，书应回来
    const restored = await env.post(`/api/backups/${before.name}/restore`, {});
    assert.equal(restored.status, 200);
    const afterRestore = await env.get(`/api/books/${bookId}`);
    assert.equal(afterRestore.status, 200);
    assert.equal(afterRestore.data.item.title, '备份验证书');

    // 手动备份 + 设置开关
    const manual = await env.post('/api/backups/run', { reason: '手动存档' });
    assert.equal(manual.status, 200);
    assert.ok(manual.data.name.startsWith('manual-'));

    const set = await env.put('/api/backups/settings', { enabled: false, keep: 5 });
    assert.equal(set.data.enabled, false);
    assert.equal(set.data.keep, 5);
    const countBefore = (await env.get('/api/backups')).data.autoCount;
    await env.post('/api/books', { title: '不开自动备份时的书' });
    await sleep(1000);
    assert.equal((await env.get('/api/backups')).data.autoCount, countBefore);

    // 路径穿越被拒绝
    const bad = await env.post('/api/backups/..%2F..%2Fetc%2Fpasswd/restore', {});
    assert.ok(bad.status === 404 || bad.status === 400);
  } finally {
    await env.close();
  }
});
