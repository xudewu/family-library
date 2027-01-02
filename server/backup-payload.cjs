'use strict';

/** 生成 v4 完整 JSON 备份对象；主线程与后台备份 Worker 共用，保证格式完全一致。 */
const { getSetting, nowISO } = require('./db.cjs');
const { listCustomCategories, listCustomFields } = require('./taxonomy.cjs');

function exportBackup(db) {
  const settings = {};
  for (const r of db.prepare('SELECT key, value FROM settings').all()) settings[r.key] = r.value;
  settings.family_name = getSetting(db, 'family_name', '我们的家');
  return {
    app: 'family-shelf',
    version: 4,
    exportedAt: nowISO(),
    settings,
    readers: db.prepare('SELECT * FROM readers ORDER BY id').all(),
    books: db.prepare('SELECT * FROM books ORDER BY id').all(),
    readings: db.prepare('SELECT * FROM readings ORDER BY id').all(),
    sessions: db.prepare('SELECT * FROM sessions ORDER BY id').all(),
    plans: db.prepare('SELECT * FROM reading_plans ORDER BY id').all(),
    milestones: db.prepare('SELECT * FROM milestones ORDER BY id').all(),
    reviews: db.prepare('SELECT * FROM reviews ORDER BY id').all(),
    custom_categories: listCustomCategories(db),
    book_categories: db.prepare('SELECT * FROM book_categories').all(),
    custom_fields: listCustomFields(db),
    book_field_values: db.prepare('SELECT * FROM book_field_values').all(),
  };
}

module.exports = { exportBackup };
