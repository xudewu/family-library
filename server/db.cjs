'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const READINGS_DDL = `
CREATE TABLE %s (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  reader_id INTEGER NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'reading' CHECK (status IN ('reading','finished','paused','abandoned')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  current_page INTEGER NOT NULL DEFAULT 0,
  progress REAL NOT NULL DEFAULT 0,
  rating INTEGER,
  review TEXT NOT NULL DEFAULT '',
  abandoned_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS readers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  relation TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#B4532A',
  emoji TEXT NOT NULL DEFAULT '',
  birth_year INTEGER,
  yearly_goal INTEGER NOT NULL DEFAULT 12,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  isbn TEXT UNIQUE,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  orig_title TEXT NOT NULL DEFAULT '',
  authors TEXT NOT NULL DEFAULT '',
  author_country TEXT NOT NULL DEFAULT '',
  author_era TEXT NOT NULL DEFAULT '',
  author_birth TEXT NOT NULL DEFAULT '',
  author_death TEXT NOT NULL DEFAULT '',
  translators TEXT NOT NULL DEFAULT '',
  publisher TEXT NOT NULL DEFAULT '',
  publish_place TEXT NOT NULL DEFAULT '',
  published_date TEXT NOT NULL DEFAULT '',
  pages INTEGER,
  word_count INTEGER,
  price TEXT NOT NULL DEFAULT '',
  list_price REAL,
  purchase_price REAL,
  purchase_date TEXT NOT NULL DEFAULT '',
  purchase_channel TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'CNY',
  binding TEXT NOT NULL DEFAULT '',
  series TEXT NOT NULL DEFAULT '',
  series_no TEXT NOT NULL DEFAULT '',
  language TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  cover_file TEXT NOT NULL DEFAULT '',
  cover_url TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  shelf_state TEXT NOT NULL DEFAULT 'shelf',
  ownership TEXT NOT NULL DEFAULT 'owned',
  copy_count INTEGER NOT NULL DEFAULT 1,
  age_min INTEGER,
  age_max INTEGER,
  genre TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  source_url TEXT NOT NULL DEFAULT '',
  external_rating REAL,
  external_rating_count INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  extra TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

${READINGS_DDL.replace('CREATE TABLE %s', 'CREATE TABLE IF NOT EXISTS readings')};

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reading_id INTEGER NOT NULL REFERENCES readings(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL DEFAULT '',
  minutes INTEGER NOT NULL DEFAULT 0,
  pages_read INTEGER NOT NULL DEFAULT 0,
  from_page INTEGER,
  to_page INTEGER,
  progress REAL,
  mode TEXT NOT NULL DEFAULT 'solo',
  partner_reader_id INTEGER REFERENCES readers(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reading_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'plan' CHECK (kind IN ('queue','plan','goal')),
  title TEXT NOT NULL DEFAULT '',
  book_id INTEGER REFERENCES books(id) ON DELETE CASCADE,
  reader_id INTEGER REFERENCES readers(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL DEFAULT '',
  end_date TEXT NOT NULL DEFAULT '',
  target_pages INTEGER,
  target_minutes INTEGER NOT NULL DEFAULT 0,
  target_books INTEGER NOT NULL DEFAULT 0,
  target_days INTEGER NOT NULL DEFAULT 0,
  base_progress REAL NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','paused','cancelled')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS milestones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reader_id INTEGER NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'custom',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_type TEXT NOT NULL DEFAULT 'monthly',
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  reader_id INTEGER REFERENCES readers(id) ON DELETE CASCADE,
  summary TEXT NOT NULL DEFAULT '',
  highlights TEXT NOT NULL DEFAULT '',
  next_goal TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custom_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#B4532A',
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS book_categories (
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES custom_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, category_id)
);

CREATE TABLE IF NOT EXISTS custom_fields (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'number', 'date', 'select')),
  options TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS book_field_values (
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  field_id INTEGER NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  value TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (book_id, field_id)
);

-- ISBN 元数据查询缓存（纯附加表，命中即零网络请求；含未命中负缓存）
CREATE TABLE IF NOT EXISTS metadata_cache (
  isbn TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  found INTEGER NOT NULL,
  fetched_at TEXT NOT NULL
);
`;

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function nowISO() {
  return new Date().toISOString();
}

function addDays(dateStr, delta) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function daysBetween(from, to) {
  const a = new Date(`${from}T00:00:00Z`).getTime();
  const b = new Date(`${to}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
}

function isValidDateStr(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false;
  const [y, m, d] = String(s).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseJSON(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v == null ? fallback : v;
  } catch {
    return fallback;
  }
}

/** 从 "CNY 20.00" / "¥23.00" / 纯数字中提取价格数值。 */
function parsePriceFromText(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
  const m = String(v).replace(/,/g, '').match(/\d+(?:\.\d{1,2})?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** 支持导入 19.5万 / 19.5万字 / 195000 等写法。 */
function parseWordCount(v) {
  if (v == null || v === '') return null;
  const s = String(v).replace(/,/g, '').trim();
  const m = s.match(/(\d+(?:\.\d+)?)\s*(万|千|w|k)?/i);
  if (!m) return null;
  const unit = (m[2] || '').toLowerCase();
  let n = Number(m[1]);
  if (unit === '万' || unit === 'w') n *= 10000;
  if (unit === '千' || unit === 'k') n *= 1000;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function ensureColumn(db, table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

function runMigrations(db) {
  // 1. v1 老库的增量列（均为可空或带默认值，安全 ADD COLUMN）
  const bookCols = [
    ['word_count', 'word_count INTEGER'],
    ['list_price', 'list_price REAL'],
    ['purchase_price', 'purchase_price REAL'],
    ['purchase_date', "purchase_date TEXT NOT NULL DEFAULT ''"],
    ['purchase_channel', "purchase_channel TEXT NOT NULL DEFAULT ''"],
    ['currency', "currency TEXT NOT NULL DEFAULT 'CNY'"],
    ['shelf_state', "shelf_state TEXT NOT NULL DEFAULT 'shelf'"],
    ['ownership', "ownership TEXT NOT NULL DEFAULT 'owned'"],
    ['copy_count', 'copy_count INTEGER NOT NULL DEFAULT 1'],
    ['age_min', 'age_min INTEGER'],
    ['age_max', 'age_max INTEGER'],
    // v3 深度书目字段（作者国家/年代、系列序号、原著名、私人备注）
    ['orig_title', "orig_title TEXT NOT NULL DEFAULT ''"],
    ['author_country', "author_country TEXT NOT NULL DEFAULT ''"],
    ['author_era', "author_era TEXT NOT NULL DEFAULT ''"],
    ['author_birth', "author_birth TEXT NOT NULL DEFAULT ''"],
    ['author_death', "author_death TEXT NOT NULL DEFAULT ''"],
    ['series_no', "series_no TEXT NOT NULL DEFAULT ''"],
    ['notes', "notes TEXT NOT NULL DEFAULT ''"],
    // v4 多维分类字段
    ['genre', "genre TEXT NOT NULL DEFAULT ''"],
  ];
  for (const [name, ddl] of bookCols) ensureColumn(db, 'books', name, ddl);

  ensureColumn(db, 'sessions', 'mode', "mode TEXT NOT NULL DEFAULT 'solo'");
  ensureColumn(db, 'sessions', 'partner_reader_id', 'partner_reader_id INTEGER REFERENCES readers(id) ON DELETE SET NULL');

  // 2. readings 状态 CHECK 约束扩展（增加 abandoned）并补 review / abandoned_at 列，需要重建表
  const ddlRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'readings'").get();
  const needsRebuild = ddlRow && !String(ddlRow.sql).includes('abandoned');
  if (needsRebuild) {
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN IMMEDIATE');
      db.exec('DROP TABLE IF EXISTS readings_new');
      db.exec(READINGS_DDL.replace('%s', 'readings_new'));
      db.exec(`
        INSERT INTO readings_new(id, book_id, reader_id, status, started_at, finished_at, current_page, progress, rating, review, abandoned_at, created_at, updated_at)
        SELECT id, book_id, reader_id, status, started_at, finished_at, current_page, progress, rating, '' AS review, NULL AS abandoned_at, created_at, updated_at
        FROM readings
      `);
      db.exec('DROP TABLE readings');
      db.exec('ALTER TABLE readings_new RENAME TO readings');
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      db.exec('PRAGMA foreign_keys = ON');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
  } else {
    ensureColumn(db, 'readings', 'review', "review TEXT NOT NULL DEFAULT ''");
    ensureColumn(db, 'readings', 'abandoned_at', 'abandoned_at TEXT');
  }

  // 3. 回填定价数值，保证升级老库后定价立即可统计
  const rows = db.prepare("SELECT id, price FROM books WHERE list_price IS NULL AND trim(price) <> ''").all();
  if (rows.length) {
    const upd = db.prepare('UPDATE books SET list_price = ? WHERE id = ?');
    for (const r of rows) upd.run(parsePriceFromText(r.price), r.id);
  }

  // 4. 索引（必须在新增列就绪后创建）
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);
    CREATE INDEX IF NOT EXISTS idx_books_created_at ON books(created_at);
    CREATE INDEX IF NOT EXISTS idx_books_category ON books(category);
    CREATE INDEX IF NOT EXISTS idx_books_shelf_state ON books(shelf_state);
    CREATE INDEX IF NOT EXISTS idx_books_purchase_date ON books(purchase_date);
    CREATE INDEX IF NOT EXISTS idx_readings_book ON readings(book_id);
    CREATE INDEX IF NOT EXISTS idx_readings_reader ON readings(reader_id);
    CREATE INDEX IF NOT EXISTS idx_readings_status ON readings(status);
    CREATE INDEX IF NOT EXISTS idx_sessions_reading ON sessions(reading_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_date ON sessions(date);
    CREATE INDEX IF NOT EXISTS idx_plans_reader ON reading_plans(reader_id, status);
    CREATE INDEX IF NOT EXISTS idx_plans_book ON reading_plans(book_id);
    CREATE INDEX IF NOT EXISTS idx_milestones_reader ON milestones(reader_id, date);
    CREATE INDEX IF NOT EXISTS idx_reviews_range ON reviews(start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_books_genre ON books(genre);
    CREATE INDEX IF NOT EXISTS idx_book_categories_category ON book_categories(category_id);
    CREATE INDEX IF NOT EXISTS idx_book_field_values_field ON book_field_values(field_id);
  `);
  db.exec('PRAGMA user_version = 4');
}

function openDatabase(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'library.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  runMigrations(db);
  // 复用已编译的 SQL 语句，避免每次请求重复 prepare（对高频读路径显著降低 CPU）
  if (!db.q) {
    const cache = new Map();
    db.q = (sql) => {
      let stmt = cache.get(sql);
      if (!stmt) { stmt = db.prepare(sql); cache.set(sql, stmt); }
      return stmt;
    };
  }
  return db;
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}

function getSetting(db, key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

module.exports = {
  openDatabase, transaction, getSetting, setSetting, todayStr, nowISO, addDays, daysBetween,
  isValidDateStr, parseJSON, parsePriceFromText, parseWordCount,
};
