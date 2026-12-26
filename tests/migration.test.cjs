'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { openDatabase } = require('../server/db.cjs');

test('v1 老数据库无损迁移到 v2（表结构、数据、外键与 CHECK 扩展）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-mig-v1-'));
  const dbPath = path.join(dir, 'library.db');
  const raw = new DatabaseSync(dbPath);
  raw.exec('PRAGMA foreign_keys = ON;');
  // 严格复刻 v1.0.0 的表结构（不含 v2 新列，readings CHECK 不含 abandoned）
  raw.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE readers (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, relation TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#B4532A', emoji TEXT NOT NULL DEFAULT '', birth_year INTEGER,
      yearly_goal INTEGER NOT NULL DEFAULT 12, is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE books (
      id INTEGER PRIMARY KEY AUTOINCREMENT, isbn TEXT UNIQUE, title TEXT NOT NULL, subtitle TEXT NOT NULL DEFAULT '',
      authors TEXT NOT NULL DEFAULT '', translators TEXT NOT NULL DEFAULT '', publisher TEXT NOT NULL DEFAULT '',
      publish_place TEXT NOT NULL DEFAULT '', published_date TEXT NOT NULL DEFAULT '', pages INTEGER,
      price TEXT NOT NULL DEFAULT '', binding TEXT NOT NULL DEFAULT '', series TEXT NOT NULL DEFAULT '',
      language TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
      cover_file TEXT NOT NULL DEFAULT '', cover_url TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'manual', source_url TEXT NOT NULL DEFAULT '',
      external_rating REAL, external_rating_count INTEGER, extra TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE readings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      reader_id INTEGER NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'reading' CHECK (status IN ('reading','finished','paused')),
      started_at TEXT NOT NULL, finished_at TEXT, current_page INTEGER NOT NULL DEFAULT 0,
      progress REAL NOT NULL DEFAULT 0, rating INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reading_id INTEGER NOT NULL REFERENCES readings(id) ON DELETE CASCADE,
      date TEXT NOT NULL, start_time TEXT NOT NULL DEFAULT '', minutes INTEGER NOT NULL DEFAULT 0,
      pages_read INTEGER NOT NULL DEFAULT 0, from_page INTEGER, to_page INTEGER, progress REAL,
      note TEXT NOT NULL DEFAULT '', quote TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE INDEX idx_books_title ON books(title);
    PRAGMA user_version = 1;
  `);
  raw.prepare("INSERT INTO settings(key, value) VALUES('family_name', ?)").run('老书房');
  raw.prepare("INSERT INTO readers(name, relation, birth_year, created_at) VALUES('爸爸', '父亲', 1985, '2025-01-01')").run();
  raw.prepare("INSERT INTO books(title, authors, price, pages, created_at, updated_at) VALUES('老书A', '作者甲', 'CNY 39.80', 200, '2025-01-01', '2025-01-01')").run();
  raw.prepare("INSERT INTO books(title, authors, price, pages, created_at, updated_at) VALUES('老书B', '作者乙', '¥58.00', 300, '2025-01-01', '2025-01-01')").run();
  raw.prepare("INSERT INTO readings(id, book_id, reader_id, status, started_at, progress, rating, created_at, updated_at) VALUES(7, 1, 1, 'reading', '2025-12-01', 35, 4, '2025-12-01', '2025-12-01')").run();
  raw.prepare("INSERT INTO sessions(reading_id, date, minutes, pages_read, progress, note, created_at) VALUES(7, '2025-12-02', 30, 20, 35, '旧笔记', '2025-12-02')").run();
  raw.close();

  // 用 openDatabase 触发迁移
  const db = openDatabase(dir);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4);
  assert.equal(db.prepare('SELECT genre FROM books WHERE id = 1').get().genre, '');
  for (const t of ['custom_categories', 'book_categories', 'custom_fields', 'book_field_values']) {
    assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0);
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'family_name'").get().value, '老书房');
  const r7 = db.prepare('SELECT * FROM readings WHERE id = 7').get();
  assert.equal(r7.progress, 35);
  assert.equal(r7.rating, 4);
  assert.equal(r7.review, '');
  assert.equal(r7.status, 'reading');
  assert.equal(db.prepare('SELECT * FROM sessions WHERE reading_id = 7').get().note, '旧笔记');
  assert.equal(db.prepare('SELECT mode FROM sessions WHERE reading_id = 7').get().mode, 'solo');

  // 回填定价 + 新列默认值
  assert.equal(db.prepare('SELECT list_price FROM books WHERE id = 1').get().list_price, 39.8);
  assert.equal(db.prepare('SELECT list_price FROM books WHERE id = 2').get().list_price, 58);
  assert.equal(db.prepare('SELECT shelf_state FROM books WHERE id = 1').get().shelf_state, 'shelf');
  assert.equal(db.prepare('SELECT copy_count FROM books WHERE id = 1').get().copy_count, 1);
  // v3 深度书目字段默认值齐全
  const b1 = db.prepare('SELECT orig_title, author_country, author_era, author_birth, author_death, series_no, notes FROM books WHERE id = 1').get();
  assert.deepEqual({ ...b1 }, { orig_title: '', author_country: '', author_era: '', author_birth: '', author_death: '', series_no: '', notes: '' });

  // 外键行为在重建表后依然有效：新状态 abandoned 可写，删书级联删阅读
  db.prepare("UPDATE readings SET status = 'abandoned', review = '不读了', abandoned_at = '2026-01-01' WHERE id = 7").run();
  assert.equal(db.prepare('SELECT status FROM readings WHERE id = 7').get().status, 'abandoned');
  db.prepare('DELETE FROM books WHERE id = 1').run();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM readings WHERE id = 7').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE reading_id = 7').get().n, 0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  db.close();

  // 再次打开验证迁移幂等
  const db2 = openDatabase(dir);
  assert.equal(db2.prepare('SELECT list_price FROM books WHERE id = 2').get().list_price, 58);
  assert.equal(db2.prepare("SELECT COUNT(*) AS n FROM sessions").get().n, 0);
  db2.close();
});
