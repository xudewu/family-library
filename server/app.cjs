'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const {
  openDatabase, transaction, getSetting, setSetting, todayStr, nowISO, addDays, isValidDateStr, parseJSON,
  parsePriceFromText, parseWordCount,
} = require('./db.cjs');
const { listPlans, computeStalledReadings, SHELF_STATE_LABEL } = require('./library-ext.cjs');
const { registerExtendedRoutes } = require('./routes-ext.cjs');
const { ensureMobileSettings, isLoopback, mobileAccessMiddleware, registerMobileRoutes } = require('./mobile.cjs');
const {
  taxonomyVocab, AGE_BANDS, listCustomCategories, listCustomFields, attachBookTaxonomies,
  applyBookTaxonomies, validateCategoryBody, validateFieldBody, readBookTaxonomies,
} = require('./taxonomy.cjs');
const { createBackupManager } = require('./backup.cjs');
const { createMetadataCache } = require('./metadata-cache.cjs');
const { getUpdateSettings, setUpdateSettings } = require('./updater.cjs');
const { normalizeISBN } = require('./isbn.cjs');
const { lookupByISBN, searchBooks, downloadCover, formatISBN, inferAuthorHints } = require('./metadata.cjs');
const { computeAnalytics } = require('./analytics.cjs');
const { fallbackCover } = require('./covers.cjs');
const { seedDemo } = require('./demo.cjs');

const APP_VERSION = '1.4.0';

/* ----------------------------- 小工具 ----------------------------- */

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function str(v, max = 4000) {
  if (v == null) return '';
  return String(v).trim().slice(0, max);
}

function nullableInt(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function parseTagsInput(v) {
  if (Array.isArray(v)) return v.map((x) => str(x, 24)).filter(Boolean).slice(0, 20);
  return String(v || '').split(/[,，、;；]/).map((x) => str(x, 24)).filter(Boolean).slice(0, 20);
}

function tagsToString(v) {
  return parseTagsInput(v).join(',');
}

function tagsToArray(s) {
  return String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
}

function escapeLike(q) {
  return String(q).replace(/[\\%_]/g, (m) => `\\${m}`);
}

function sendCsv(res, filename, csv) {
  const buf = Buffer.from(`\uFEFF${csv}`, 'utf8');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows) {
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** 解析 RFC 4180 风格 CSV（支持引号、转义引号、单元格内换行、BOM）。 */
function parseCSV(text) {
  const s = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

/* ----------------------------- 数据读取 ----------------------------- */

const BOOK_FIELDS = [
  'isbn', 'title', 'subtitle', 'orig_title', 'authors', 'author_country', 'author_era', 'author_birth', 'author_death',
  'translators', 'publisher', 'publish_place', 'published_date', 'pages',
  'price',   'binding', 'series', 'series_no', 'language', 'category', 'genre', 'description', 'cover_file', 'cover_url', 'location', 'tags',
  'source', 'source_url', 'external_rating', 'external_rating_count', 'notes', 'extra',
];

function parseBookRow(row) {
  const extra = parseJSON(row.extra, {});
  const pages = row.pages == null ? null : Number(row.pages);
  const wordCount = row.word_count == null ? null : Number(row.word_count);
  const listPrice = row.list_price == null ? parsePriceFromText(row.price) : Number(row.list_price);
  const purchasePrice = row.purchase_price == null ? null : Number(row.purchase_price);
  return {
    ...row,
    pages,
    word_count: wordCount && wordCount > 0 ? wordCount : null,
    list_price: listPrice,
    purchase_price: purchasePrice,
    copy_count: Number(row.copy_count) > 0 ? Number(row.copy_count) : 1,
    age_min: row.age_min == null ? null : Number(row.age_min),
    age_max: row.age_max == null ? null : Number(row.age_max),
    shelf_state: row.shelf_state || 'shelf',
    ownership: row.ownership || 'owned',
    currency: row.currency || 'CNY',
    purchase_discount: listPrice > 0 && purchasePrice != null ? Math.round((purchasePrice / listPrice) * 100) / 10 : null,
    external_rating: row.external_rating == null ? null : Number(row.external_rating),
    external_rating_count: row.external_rating_count == null ? null : Number(row.external_rating_count),
    extra,
    tags: tagsToArray(row.tags),
    tags_text: row.tags || '',
    isbn_formatted: row.isbn ? formatISBN(row.isbn) : '',
    cover_endpoint: `/api/books/${row.id}/cover?v=${encodeURIComponent(row.updated_at || row.created_at || '')}`,
  };
}

function readerMini(r) {
  if (!r) return null;
  return { id: r.id, name: r.name, relation: r.relation, color: r.color, emoji: r.emoji };
}

function getReaderMap(db) {
  const map = new Map();
  for (const r of db.prepare('SELECT * FROM readers ORDER BY id').all()) map.set(r.id, readerMini(r));
  return map;
}

function getSessionAgg(db, readingIds = null) {
  const map = new Map();
  if (readingIds && !readingIds.length) return map;
  const where = readingIds ? `WHERE reading_id IN (${readingIds.map(() => '?').join(',')})` : '';
  const rows = db.prepare(`
    SELECT reading_id, COUNT(*) AS session_count, COALESCE(SUM(minutes),0) AS total_minutes,
           COALESCE(SUM(pages_read),0) AS total_pages, MAX(date) AS last_read,
           SUM(CASE WHEN trim(note) <> '' OR trim(quote) <> '' THEN 1 ELSE 0 END) AS notes_count
    FROM sessions ${where} GROUP BY reading_id
  `).all(...(readingIds || []));
  for (const r of rows) map.set(r.reading_id, r);
  return map;
}

/** 构建图书 DTO；传 bookIds 时仅物化指定图书及其关联数据，避免全量加载。 */
function buildBookDtos(db, bookIds = null) {
  const only = bookIds ? [...new Set(bookIds.map(Number).filter((x) => Number.isInteger(x) && x > 0))] : null;
  const books = only
    ? (only.length ? db.prepare(`SELECT * FROM books WHERE id IN (${only.map(() => '?').join(',')}) ORDER BY id`).all(...only) : [])
    : db.prepare('SELECT * FROM books ORDER BY id').all();
  const readings = only
    ? (books.length
      ? db.prepare(`SELECT * FROM readings WHERE book_id IN (${books.map(() => '?').join(',')}) ORDER BY id`).all(...books.map((b) => b.id))
      : [])
    : db.prepare('SELECT * FROM readings ORDER BY id').all();
  const readers = getReaderMap(db);
  const agg = getSessionAgg(db, books.length ? readings.map((r) => r.id) : []);
  const byBook = new Map();
  for (const r of readings) {
    if (!byBook.has(r.book_id)) byBook.set(r.book_id, []);
    byBook.get(r.book_id).push(r);
  }
  const catDefs = listCustomCategories(db);
  const catMap = new Map(catDefs.map((c) => [c.id, c]));
  const fieldDefs = listCustomFields(db);
  const fieldMap = new Map(fieldDefs.map((f) => [f.id, f]));
  const { cats: bookCats, vals: bookVals } = only ? readBookTaxonomies(db, books.map((b) => b.id)) : readBookTaxonomies(db);
  return books.map((row) => {
    const b = parseBookRow(row);
    const catIds = bookCats.get(b.id) || [];
    const fvals = {};
    for (const [fid, v] of Object.entries(bookVals.get(b.id) || {})) {
      const f = fieldMap.get(Number(fid));
      if (f) fvals[f.name] = v;
    }
    const brs = byBook.get(b.id) || [];
    const active = brs.filter((r) => r.status === 'reading' || r.status === 'paused');
    let readingCount = 0;
    let finishedCount = 0;
    let sessionCount = 0;
    let totalMinutes = 0;
    let notesCount = 0;
    let lastRead = '';
    let latestProgress = 0;
    for (const r of brs) {
      const a = agg.get(r.id);
      if (a) {
        sessionCount += a.session_count;
        totalMinutes += a.total_minutes;
        notesCount += a.notes_count || 0;
        if (a.last_read && a.last_read > lastRead) lastRead = a.last_read;
      }
      if (r.status === 'finished') finishedCount += 1;
      readingCount += 1;
      latestProgress = Math.max(latestProgress, r.progress || 0);
    }
    const hasReading = brs.some((r) => r.status === 'reading');
    const hasPaused = brs.some((r) => r.status === 'paused');
    const status = hasReading ? 'reading' : (hasPaused ? 'paused' : (finishedCount > 0 ? 'finished' : 'unread'));
    const activeReaders = active.map((r) => ({
      ...(readers.get(r.reader_id) || {}),
      reading_id: r.id, status: r.status, progress: r.progress, current_page: r.current_page,
    }));
    const seen = new Set();
    const allReaders = [];
    for (const r of brs) {
      if (seen.has(r.reader_id)) continue;
      seen.add(r.reader_id);
      const rm = readers.get(r.reader_id);
      if (rm) allReaders.push(rm);
    }
    return {
      ...b,
      custom_categories: catIds.map((id) => catMap.get(id)).filter(Boolean),
      custom_category_ids: catIds,
      custom_fields: fvals,
      reading_count: readingCount,
      finished_count: finishedCount,
      session_count: sessionCount,
      total_minutes: totalMinutes,
      notes_count: notesCount,
      last_read: lastRead,
      latest_progress: Math.round(latestProgress * 10) / 10,
      status,
      active_readers: activeReaders,
      readers: allReaders,
    };
  });
}

function distinctBookValues(db, column, shelfOnly = false) {
  const where = shelfOnly ? "WHERE shelf_state NOT IN ('wishlist','archived')" : '';
  return db.prepare(`SELECT DISTINCT ${column} AS v FROM books ${where}`).all()
    .map((r) => r.v).filter(Boolean).sort((a, b) => String(a).localeCompare(String(b), 'zh'));
}

function computeFacets(db) {
  const shelfTags = db.prepare("SELECT tags FROM books WHERE shelf_state NOT IN ('wishlist','archived') AND tags <> ''").all();
  const tagSet = new Set();
  for (const r of shelfTags) for (const t of String(r.tags).split(',')) { const x = t.trim(); if (x) tagSet.add(x); }
  const counts = db.prepare('SELECT shelf_state, COUNT(*) AS n FROM books GROUP BY shelf_state').all();
  const byState = { shelf: 0, wishlist: 0, archived: 0 };
  let all = 0;
  for (const c of counts) { all += c.n; if (c.shelf_state in byState) byState[c.shelf_state] = c.n; }
  const owned = byState.shelf;
  return {
    categories: distinctBookValues(db, 'category', true),
    genres: distinctBookValues(db, 'genre', true),
    customCategories: listCustomCategories(db),
    customFields: listCustomFields(db),
    locations: distinctBookValues(db, 'location', true),
    tags: [...tagSet].sort((a, b) => a.localeCompare(b, 'zh')),
    publishers: distinctBookValues(db, 'publisher', false),
    channels: distinctBookValues(db, 'purchase_channel', false),
    shelfCounts: { owned, shelf: owned, wishlist: byState.wishlist, archived: byState.archived, all },
  };
}

/** 在 SQL 层完成筛选与排序键聚合，仅对当前页物化完整 DTO；保持与旧版完全一致的筛选/排序/ facets 语义。 */
function listBooks(db, query = {}) {
  const facets = computeFacets(db);
  const where = [];
  const params = [];
  const push = (sql, ...vals) => { where.push(sql); params.push(...vals); };

  if (query.shelfState && query.shelfState !== 'all') {
    if (query.shelfState === 'owned') push("b.shelf_state NOT IN ('wishlist','archived')");
    else push('COALESCE(b.shelf_state, ?) = ?', 'shelf', query.shelfState);
  }
  const q = str(query.query, 200).toLowerCase();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    push(`(
      lower(
        COALESCE(b.title,'') || ' ' || COALESCE(b.subtitle,'') || ' ' || COALESCE(b.authors,'') || ' ' ||
        COALESCE(b.translators,'') || ' ' || COALESCE(b.publisher,'') || ' ' || COALESCE(b.isbn,'') || ' ' ||
        COALESCE(b.series,'') || ' ' || COALESCE(b.tags,'') || ' ' || COALESCE(b.category,'') || ' ' ||
        COALESCE(b.genre,'') || ' ' || COALESCE(b.description,'') || ' ' || COALESCE(b.location,'') || ' ' ||
        COALESCE(b.purchase_channel,'')
      ) LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM book_categories bc JOIN custom_categories cc ON cc.id = bc.category_id WHERE bc.book_id = b.id AND lower(cc.name) LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM book_field_values fv WHERE fv.book_id = b.id AND lower(fv.value) LIKE ? ESCAPE '\\')
    )`, like, like, like);
  }
  if (query.status && query.status !== 'all') {
    const r = (s) => `EXISTS (SELECT 1 FROM readings r WHERE r.book_id = b.id AND r.status = '${s}')`;
    if (query.status === 'reading') push(r('reading'));
    else if (query.status === 'paused') push(`NOT ${r('reading')} AND ${r('paused')}`);
    else if (query.status === 'finished') push(`NOT ${r('reading')} AND NOT ${r('paused')} AND ${r('finished')}`);
    else if (query.status === 'unread') push('NOT EXISTS (SELECT 1 FROM readings r WHERE r.book_id = b.id AND r.status IN (\'reading\',\'paused\',\'finished\'))');
  }
  if (query.category) push('b.category = ?', query.category);
  if (query.genre) push('b.genre = ?', query.genre);
  if (query.ageBand) {
    const band = AGE_BANDS.find((x) => x.key === query.ageBand);
    if (band) {
      if (band.key === 'all') push('((b.age_min IS NULL AND b.age_max IS NULL) OR (COALESCE(b.age_min,0) <= 0 AND COALESCE(b.age_max,120) >= 120))');
      else push('COALESCE(b.age_min,0) <= ? AND COALESCE(b.age_max,120) >= ?', band.max, band.min);
    }
  }
  if (query.customCategory) {
    push('EXISTS (SELECT 1 FROM book_categories bc LEFT JOIN custom_categories cc ON cc.id = bc.category_id WHERE bc.book_id = b.id AND (bc.category_id = ? OR cc.name = ?))',
      Number(query.customCategory) || -1, query.customCategory);
  }
  if (query.customField && query.customFieldValue) {
    push('EXISTS (SELECT 1 FROM book_field_values fv JOIN custom_fields cf ON cf.id = fv.field_id WHERE fv.book_id = b.id AND cf.name = ? AND lower(fv.value) LIKE ? ESCAPE \'\\\')',
      str(query.customField, 40), `%${escapeLike(str(query.customFieldValue, 200).toLowerCase())}%`);
  }
  if (query.location) push('b.location = ?', query.location);
  if (query.tag) push("instr(',' || COALESCE(b.tags,'') || ',', ',' || ? || ',') > 0", query.tag);
  if (query.channel) push('b.purchase_channel = ?', query.channel);
  if (query.publisher) push('b.publisher = ?', query.publisher);
  if (query.readerId) push('EXISTS (SELECT 1 FROM readings r WHERE r.book_id = b.id AND r.reader_id = ?)', Number(query.readerId));
  if (query.missing && query.missing !== 'all') {
    const map = {
      purchase: '(b.purchase_price IS NULL AND COALESCE(b.purchase_date,\'\') = \'\' AND COALESCE(b.purchase_channel,\'\') = \'\')',
      word_count: '(b.word_count IS NULL OR b.word_count = 0)',
      published: '(COALESCE(b.published_date,\'\') = \'\' OR COALESCE(b.publisher,\'\') = \'\')',
      pages: '(b.pages IS NULL)',
    };
    if (map[query.missing]) push(map[query.missing]);
  }

  const sort = query.sort || 'recent';
  // 仅当按阅读/时长/进度排序时才需要聚合，避免每次请求都全表扫描 sessions
  const rows = db.prepare(`
    SELECT b.id, b.title, b.authors, b.created_at, b.published_date, b.purchase_date,
           b.purchase_price, b.word_count
    FROM books b ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
  `).all(...params);
  if (['reads', 'minutes', 'progress'].includes(sort) && rows.length) {
    const agg = new Map(db.prepare(`
      SELECT r.book_id, COUNT(*) AS reading_count,
             SUM(COALESCE(sa.minutes,0)) AS total_minutes,
             MAX(COALESCE(r.progress,0)) AS latest_progress
      FROM readings r
      LEFT JOIN (SELECT reading_id, SUM(minutes) AS minutes FROM sessions GROUP BY reading_id) sa ON sa.reading_id = r.id
      GROUP BY r.book_id
    `).all().map((a) => [a.book_id, a]));
    for (const row of rows) {
      const a = agg.get(row.id);
      row.reading_count = a ? a.reading_count : 0;
      row.total_minutes = a ? a.total_minutes : 0;
      row.latest_progress = a ? a.latest_progress : 0;
    }
  }
  const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  const sorters = {
    recent: (a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id,
    title: (a, b) => collator.compare(a.title, b.title),
    author: (a, b) => collator.compare(a.authors, b.authors) || collator.compare(a.title, b.title),
    published: (a, b) => String(b.published_date || '').localeCompare(String(a.published_date || '')),
    purchase_date: (a, b) => String(b.purchase_date || '0000').localeCompare(String(a.purchase_date || '0000')),
    purchase_price: (a, b) => (b.purchase_price ?? -1) - (a.purchase_price ?? -1),
    word_count: (a, b) => (b.word_count || 0) - (a.word_count || 0),
    reads: (a, b) => b.reading_count - a.reading_count || b.total_minutes - a.total_minutes,
    minutes: (a, b) => b.total_minutes - a.total_minutes || b.reading_count - a.reading_count,
    progress: (a, b) => b.latest_progress - a.latest_progress,
  };
  rows.sort(sorters[sort] || sorters.recent);
  const total = rows.length;
  const limit = query.limit === 'all' ? total : clamp(Number(query.limit) || 200, 1, 1000);
  const offset = Math.max(0, Number(query.offset) || 0);
  const page = rows.slice(offset, offset + limit);
  if (!page.length) return { items: [], total, facets };
  const dtos = buildBookDtos(db, page.map((r) => r.id));
  const byId = new Map(dtos.map((d) => [d.id, d]));
  return { items: page.map((r) => byId.get(r.id)).filter(Boolean), total, facets };
}

function sessionDto(s) {
  return { ...s };
}

function buildReadingDto(db, row, ctx) {
  const bookRow = ctx.bookById.get(row.book_id);
  const book = bookRow || null;
  const reader = ctx.readers.get(row.reader_id) || null;
  const sessions = (ctx.sessionsByReading.get(row.id) || []).map((s) => ({ ...sessionDto(s), partner: ctx.readers.get(s.partner_reader_id) || null }));
  const agg = ctx.agg.get(row.id) || { session_count: 0, total_minutes: 0, total_pages: 0, notes_count: 0, last_read: '' };
  return {
    ...row,
    progress: Number(row.progress) || 0,
    book: book ? {
      id: book.id, title: book.title, authors: book.authors, category: book.category, publisher: book.publisher,
      pages: book.pages, word_count: book.word_count, shelf_state: book.shelf_state, cover_endpoint: book.cover_endpoint, isbn: book.isbn, isbn_formatted: book.isbn_formatted,
    } : null,
    reader,
    sessions,
    session_count: agg.session_count || 0,
    total_minutes: agg.total_minutes || 0,
    total_pages: agg.total_pages || 0,
    notes_count: agg.notes_count || 0,
    last_read: agg.last_read || '',
    latest_note: sessions.find((s) => s.note || s.quote) || null,
  };
}

const BOOK_SUMMARY_COLS = 'id, title, authors, category, publisher, pages, word_count, shelf_state, cover_file, cover_url, isbn, created_at, updated_at';

function lightBookMap(db, bookIds = null) {
  if (bookIds) {
    const ids = [...new Set(bookIds.map(Number).filter((x) => Number.isInteger(x) && x > 0))];
    if (!ids.length) return new Map();
    const ph = ids.map(() => '?').join(',');
    return new Map(db.prepare(`SELECT ${BOOK_SUMMARY_COLS} FROM books WHERE id IN (${ph})`).all(...ids).map((b) => [b.id, parseBookRow(b)]));
  }
  return new Map(db.prepare(`SELECT ${BOOK_SUMMARY_COLS} FROM books ORDER BY id`).all().map((b) => [b.id, parseBookRow(b)]));
}

/** 仅加载所需 reading 的会话与聚合，避免全表 sessions 物化。 */
function buildReadingContext(db, readingIds = null) {
  const readers = getReaderMap(db);
  const ids = readingIds === null ? db.prepare('SELECT id FROM readings').all().map((r) => r.id) : [...new Set(readingIds)];
  let bookById = new Map();
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const bookIds = db.prepare(`SELECT DISTINCT book_id FROM readings WHERE id IN (${ph})`).all(...ids).map((r) => r.book_id);
    bookById = lightBookMap(db, bookIds);
  }
  const agg = getSessionAgg(db, ids);
  const sessionsByReading = new Map();
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    for (const s of db.prepare(`SELECT * FROM sessions WHERE reading_id IN (${ph}) ORDER BY date DESC, id DESC`).all(...ids)) {
      if (!sessionsByReading.has(s.reading_id)) sessionsByReading.set(s.reading_id, []);
      sessionsByReading.get(s.reading_id).push(s);
    }
  }
  return { bookById, readers, agg, sessionsByReading };
}

function getReadingDto(db, id) {
  const row = db.prepare('SELECT * FROM readings WHERE id = ?').get(id);
  if (!row) return null;
  return buildReadingDto(db, row, buildReadingContext(db, [id]));
}

function listReadings(db, query = {}) {
  const where = [];
  const params = [];
  if (query.readerId) { where.push('reader_id = ?'); params.push(Number(query.readerId)); }
  if (query.bookId) { where.push('book_id = ?'); params.push(Number(query.bookId)); }
  if (query.status && query.status !== 'all') { where.push('status = ?'); params.push(query.status); }
  const rows = db.prepare(`SELECT * FROM readings ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (status = 'reading') DESC, COALESCE(finished_at, started_at) DESC, id DESC`).all(...params);
  const ctx = buildReadingContext(db, rows.map((r) => r.id));
  return rows.map((r) => buildReadingDto(db, r, ctx));
}

function listNotes(db, query = {}) {
  const readers = getReaderMap(db);
  const type = str(query.type, 20) || 'all';
  const limit = query.limit ? clamp(Number(query.limit) || 50, 1, 500) : 200;
  const q = str(query.q, 100).toLowerCase();
  const rFilters = [];
  const rParams = [];
  if (query.readerId) { rFilters.push('r.reader_id = ?'); rParams.push(Number(query.readerId)); }
  if (query.bookId) { rFilters.push('r.book_id = ?'); rParams.push(Number(query.bookId)); }
  let rows = [];
  let total = 0;
  // 两类笔记各自在 SQL 层排序并 LIMIT，再合并取前 limit；total 用 COUNT 精确计算，避免全量物化
  if (type !== 'review') {
    const cond = ["(trim(s.note) <> '' OR trim(s.quote) <> '')"];
    if (type === 'quote') cond.push("trim(s.quote) <> ''");
    if (rFilters.length) cond.push(...rFilters);
    if (q) cond.push("instr(lower(s.note || ' ' || s.quote || ' ' || COALESCE(bk.title,'') || ' ' || COALESCE(rd.name,'')), ?) > 0");
    const p = [...rParams, ...(q ? [q] : [])];
    const from = 'FROM sessions s JOIN readings r ON r.id = s.reading_id LEFT JOIN books bk ON bk.id = r.book_id LEFT JOIN readers rd ON rd.id = r.reader_id';
    total += db.prepare(`SELECT COUNT(*) AS n ${from} WHERE ${cond.join(' AND ')}`).get(...p).n;
    const srows = db.prepare(`SELECT s.*, r.book_id, r.reader_id ${from} WHERE ${cond.join(' AND ')} ORDER BY s.date DESC, s.id DESC LIMIT ?`).all(...p, limit);
    rows.push(...srows.map((s) => ({
      ...s, kind: 'session', uid: `s-${s.id}`, rating: null, book: null, reader: null,
    })));
  }
  if (type === 'all' || type === 'review') {
    const cond = ["trim(readings.review) <> ''"];
    if (rFilters.length) cond.push(...rFilters.map((s) => s.replace('r.', 'readings.')));
    if (q) cond.push("instr(lower(COALESCE(readings.review,'') || '  ' || COALESCE(bk.title,'') || ' ' || COALESCE(rd.name,'')), ?) > 0");
    const p = [...rParams, ...(q ? [q] : [])];
    const from = 'FROM readings LEFT JOIN books bk ON bk.id = readings.book_id LEFT JOIN readers rd ON rd.id = readings.reader_id';
    total += db.prepare(`SELECT COUNT(*) AS n ${from} WHERE ${cond.join(' AND ')}`).get(...p).n;
    const rrows = db.prepare(`SELECT readings.id, readings.book_id, readings.reader_id, readings.review, readings.rating, readings.status, readings.progress, readings.finished_at, readings.updated_at ${from} WHERE ${cond.join(' AND ')} ORDER BY COALESCE(readings.finished_at, substr(readings.updated_at,1,10)) DESC, readings.id DESC LIMIT ?`).all(...p, limit);
    rows.push(...rrows.map((r) => {
      const date = r.finished_at || String(r.updated_at || '').slice(0, 10);
      return {
        id: r.id, reading_id: r.id, book_id: r.book_id, reader_id: r.reader_id, date,
        start_time: '', minutes: 0, pages_read: 0, progress: r.progress, quote: '', note: r.review,
        rating: r.rating, status: r.status, created_at: r.updated_at,
        kind: 'review', uid: `r-${r.id}`, book: null, reader: null,
      };
    }));
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id || (a.kind === 'review' ? -1 : 1));
  const top = rows.slice(0, limit);
  const bookById = lightBookMap(db, top.map((s) => s.book_id));
  for (const s of top) { s.book = bookById.get(s.book_id) || null; s.reader = readers.get(s.reader_id) || null; }
  return {
    total,
    items: top.map((s) => ({
      ...s,
      book: s.book ? { id: s.book.id, title: s.book.title, authors: s.book.authors, cover_endpoint: s.book.cover_endpoint, category: s.book.category } : null,
    })),
  };
}

function computeStreakFromDates(dates, today) {
  let current = 0;
  let cursor = dates.has(today) ? today : addDays(today, -1);
  while (dates.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  return current;
}

const ACTIVE_PREVIEW_LIMIT = 50;

function listReaders(db) {
  const today = todayStr();
  const year = today.slice(0, 4);
  const readers = db.prepare('SELECT * FROM readers ORDER BY id').all();
  // 每个读者仅预览最近 ACTIVE_PREVIEW_LIMIT 条在读，收集全部预览 id 一次性构建上下文
  const previewIds = db.prepare(`
    SELECT id FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY reader_id ORDER BY updated_at DESC, id DESC) AS rn
      FROM readings WHERE status IN ('reading','paused')
    ) WHERE rn <= ?
  `).all(ACTIVE_PREVIEW_LIMIT).map((x) => x.id);
  const ctx = buildReadingContext(db, previewIds);
  const previewSet = new Set(previewIds);
  return readers.map((r) => {
    const readings = db.prepare('SELECT * FROM readings WHERE reader_id = ? ORDER BY id DESC').all(r.id);
    const sessions = db.prepare(`
      SELECT s.date, COALESCE(SUM(s.minutes),0) AS minutes, COUNT(*) AS n,
             SUM(CASE WHEN trim(s.note) <> '' OR trim(s.quote) <> '' THEN 1 ELSE 0 END) AS notes
      FROM sessions s JOIN readings r ON r.id = s.reading_id WHERE r.reader_id = ? GROUP BY s.date
    `).all(r.id);
    const totalMinutes = sessions.reduce((a, s) => a + s.minutes, 0);
    const totalSessions = sessions.reduce((a, s) => a + s.n, 0);
    const notesCount = sessions.reduce((a, s) => a + (s.notes || 0), 0);
    const dates = new Set(sessions.map((s) => s.date));
    const monthMinutes = sessions.filter((s) => s.date.startsWith(today.slice(0, 7))).reduce((a, s) => a + s.minutes, 0);
    const weekMinutes = sessions.filter((s) => s.date >= addDays(today, -6)).reduce((a, s) => a + s.minutes, 0);
    const finished = readings.filter((x) => x.status === 'finished');
    const finishedThisYear = finished.filter((x) => String(x.finished_at || '').slice(0, 4) === year).length;
    const active = readings.filter((x) => x.status === 'reading' || x.status === 'paused');
    return {
      ...r,
      stats: {
        finishedTotal: finished.length,
        finishedThisYear,
        readingsTotal: readings.length,
        activeCount: active.length,
        totalMinutes,
        monthMinutes,
        weekMinutes,
        totalSessions,
        notesCount,
        activeDays: dates.size,
        currentStreak: computeStreakFromDates(dates, today),
      },
      goal: r.yearly_goal ? { year: Number(year), target: r.yearly_goal, finished: finishedThisYear, percent: Math.min(100, Math.round((finishedThisYear / r.yearly_goal) * 100)) } : null,
      active: active.filter((x) => previewSet.has(x.id)).map((x) => buildReadingDto(db, x, ctx)),
    };
  });
}

function orderByIds(dtos, ids) {
  const m = new Map(dtos.map((d) => [d.id, d]));
  return ids.map((id) => m.get(id)).filter(Boolean);
}

function overview(db) {
  const today = todayStr();
  const month = today.slice(0, 7);
  const [y, m, d] = today.split('-').map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  const weekStart = addDays(today, -dow);
  const readers = listReaders(db);
  const activeRows = db.prepare("SELECT * FROM readings WHERE status IN ('reading','paused') ORDER BY updated_at DESC, id DESC LIMIT ?").all(ACTIVE_PREVIEW_LIMIT * 2);
  const ctx = buildReadingContext(db, activeRows.map((r) => r.id));
  const currentlyReading = activeRows.filter((r) => r.status === 'reading').slice(0, ACTIVE_PREVIEW_LIMIT).map((r) => buildReadingDto(db, r, ctx));
  const paused = activeRows.filter((r) => r.status === 'paused').slice(0, ACTIVE_PREVIEW_LIMIT).map((r) => buildReadingDto(db, r, ctx));
  const notes = listNotes(db, { limit: 4 }).items;
  const totals = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN s.date LIKE ? THEN s.minutes ELSE 0 END),0) AS month_minutes,
           COALESCE(SUM(CASE WHEN s.date >= ? THEN s.minutes ELSE 0 END),0) AS week_minutes,
           COALESCE(SUM(s.minutes),0) AS total_minutes,
           COUNT(*) AS total_sessions
    FROM sessions s
  `).get(`${month}%`, weekStart);
  const finishedTotal = db.prepare("SELECT COUNT(*) AS n FROM readings WHERE status = 'finished'").get().n;
  const shelfLight = db.prepare(`
    SELECT b.id, b.category, b.created_at,
           COALESCE(agg.reading_count,0) AS reading_count, COALESCE(agg.total_minutes,0) AS total_minutes
    FROM books b
    LEFT JOIN (
      SELECT r.book_id, COUNT(*) AS reading_count,
             SUM(COALESCE(sa.minutes,0)) AS total_minutes
      FROM readings r
      LEFT JOIN (SELECT reading_id, SUM(minutes) AS minutes FROM sessions GROUP BY reading_id) sa ON sa.reading_id = r.id
      GROUP BY r.book_id
    ) agg ON agg.book_id = b.id
    WHERE b.shelf_state NOT IN ('wishlist','archived') ORDER BY b.id
  `).all();
  const shelfCount = shelfLight.length;
  const wishlistCount = db.prepare("SELECT COUNT(*) AS n FROM books WHERE shelf_state = 'wishlist'").get().n;
  const allPlans = listPlans(db).items;
  const categories = [...shelfLight.reduce((map, b) => {
    const k = b.category || '未分类';
    map.set(k, (map.get(k) || 0) + 1);
    return map;
  }, new Map())].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  const recentIds = [...shelfLight].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id).slice(0, 5).map((b) => b.id);
  const featuredIds = [...shelfLight].sort((a, b) => b.reading_count - a.reading_count || b.total_minutes - a.total_minutes).slice(0, 6).map((b) => b.id);
  const cardDtos = buildBookDtos(db, [...new Set([...recentIds, ...featuredIds])]);
  const recentBooks = orderByIds(cardDtos, recentIds);
  const featured = orderByIds(cardDtos, featuredIds);
  return {
    version: APP_VERSION,
    familyName: getSetting(db, 'family_name', '我们的家'),
    onboarded: getSetting(db, 'onboarded', '0') === '1',
    demoLoaded: getSetting(db, 'demo_loaded', '0') === '1',
    today,
    stats: {
      books: shelfCount,
      wishlistCount,
      activePlanCount: allPlans.filter((p) => p.kind === 'plan' && p.status === 'active' && p.pace !== 'done').length,
      overduePlanCount: allPlans.filter((p) => p.pace === 'overdue').length,
      queueCount: allPlans.filter((p) => p.kind === 'queue' && p.status === 'active').length,
      stalledCount: computeStalledReadings(db).length,
      reviewsCount: db.prepare("SELECT COUNT(*) AS n FROM readings WHERE trim(review) <> ''").get().n,
      readers: readers.length,
      readingNow: db.prepare("SELECT COUNT(*) AS n FROM readings WHERE status = 'reading'").get().n,
      readingNowReaders: db.prepare("SELECT COUNT(DISTINCT reader_id) AS n FROM readings WHERE status = 'reading'").get().n,
      finishedTotal,
      notesCount: db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE trim(note) <> '' OR trim(quote) <> ''").get().n,
      totalMinutes: totals.total_minutes,
      monthMinutes: totals.month_minutes,
      weekMinutes: totals.week_minutes,
      totalSessions: totals.total_sessions,
      categories,
    },
    currentlyReading,
    paused,
    recentNotes: notes,
    recentBooks,
    featuredBooks: featured,
    readers,
  };
}

/* ----------------------------- 图书写入 ----------------------------- */

function normalizeShelfState(v, fallback = 'shelf') {
  const raw = str(v, 30);
  const map = {
    shelf: 'shelf', 在架藏书: 'shelf', 在架: 'shelf', queue: 'queue', 待读: 'queue', 待读队列: 'queue',
    wishlist: 'wishlist', 想读: 'wishlist', 想读清单: 'wishlist', 待购: 'wishlist',
    archived: 'archived', 已归档: 'archived', 归档: 'archived', 转出: 'archived',
  };
  return map[raw] || (raw ? 'shelf' : fallback);
}

function bookPayloadFromBody(body, { partial = false } = {}) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  if (has('isbn')) {
    const raw = str(body.isbn, 40);
    if (!raw) out.isbn = null;
    else {
      const n = normalizeISBN(raw);
      if (!n.valid) throw httpError(400, n.reason || 'ISBN 格式不正确', 'INVALID_ISBN');
      out.isbn = n.isbn13;
    }
  }
  if (has('title')) out.title = str(body.title, 300);
  else if (!partial) out.title = '';
  if (has('subtitle')) out.subtitle = str(body.subtitle, 300);
  if (has('authors')) out.authors = Array.isArray(body.authors) ? body.authors.join(' / ') : str(body.authors, 500);
  if (has('translators')) out.translators = Array.isArray(body.translators) ? body.translators.join(' / ') : str(body.translators, 500);
  for (const [key, max] of [['orig_title', 300], ['author_country', 120], ['author_era', 120], ['author_birth', 60], ['author_death', 60], ['publisher', 200], ['publish_place', 120], ['published_date', 60], ['price', 60], ['binding', 60], ['series', 200], ['series_no', 80], ['language', 60], ['category', 60], ['genre', 80], ['description', 12000], ['location', 120], ['source_url', 1000], ['purchase_channel', 120], ['currency', 8], ['notes', 4000]]) {
    if (has(key)) out[key] = key === 'currency' ? (str(body[key], 8).toUpperCase() || 'CNY') : str(body[key], max);
  }
  if (has('pages')) {
    const p = nullableInt(body.pages);
    out.pages = p && p > 0 ? p : null;
  }
  if (has('word_count')) {
    if (body.word_count === '' || body.word_count == null) out.word_count = null;
    else {
      const w = parseWordCount(body.word_count);
      if (!w) throw httpError(400, '字数格式不正确，可填写如 120000 或 12万');
      out.word_count = w;
    }
  }
  const parseMoney = (v, label) => {
    if (v === '' || v == null) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 10000000) throw httpError(400, `${label}应为不小于 0 的数字`);
    return Math.round(n * 100) / 100;
  };
  if (has('list_price')) out.list_price = parseMoney(body.list_price, '定价');
  else if (has('price') && out.price) out.list_price = parsePriceFromText(out.price);
  if (has('purchase_price')) out.purchase_price = parseMoney(body.purchase_price, '实付金额');
  if (has('purchase_date')) {
    const d = str(body.purchase_date, 10);
    if (d && !isValidDateStr(d)) throw httpError(400, '购买日期格式应为 YYYY-MM-DD');
    out.purchase_date = d;
  }
  if (has('shelf_state')) out.shelf_state = normalizeShelfState(body.shelf_state);
  if (has('ownership')) {
    const o = str(body.ownership, 20) || 'owned';
    out.ownership = ['owned', 'gift', 'borrowed', 'digital'].includes(o) ? o : 'owned';
  }
  if (has('copy_count')) {
    const c = nullableInt(body.copy_count);
    if (c == null || c < 1 || c > 99) throw httpError(400, '复本册数应为 1–99 的整数');
    out.copy_count = c;
  }
  if (has('age_min')) out.age_min = body.age_min === '' || body.age_min == null ? null : clamp(nullableInt(body.age_min) ?? 0, 0, 120);
  if (has('age_max')) out.age_max = body.age_max === '' || body.age_max == null ? null : clamp(nullableInt(body.age_max) ?? 0, 0, 120);

  if (has('external_rating')) {
    const n = Number(body.external_rating);
    out.external_rating = Number.isFinite(n) && n > 0 ? n : null;
  }
  if (has('external_rating_count')) out.external_rating_count = nullableInt(body.external_rating_count);
  if (has('tags')) out.tags = tagsToString(body.tags);
  if (has('cover_url')) out.cover_url = str(body.cover_url, 1500);
  if (has('extra')) out.extra = JSON.stringify(typeof body.extra === 'object' && body.extra ? body.extra : parseJSON(body.extra, {}));
  if (has('source')) out.source = str(body.source, 40) || 'manual';
  if (has('cover_file')) out.cover_file = str(body.cover_file, 200);
  return out;
}

function saveCoverDataUrl(dataUrl, coversDir, prefix) {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) throw httpError(400, '封面图片格式不支持（请选择 JPG、PNG、WebP 或 GIF）');
  const ext = m[1].toLowerCase() === 'jpeg' ? '.jpg' : `.${m[1].toLowerCase()}`;
  const buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64');
  if (buf.length > 6 * 1024 * 1024) throw httpError(400, '封面图片不能超过 6MB');
  fs.mkdirSync(coversDir, { recursive: true });
  const filename = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`;
  fs.writeFileSync(path.join(coversDir, filename), buf);
  return filename;
}

function removeCoverFile(coversDir, filename) {
  if (!filename) return;
  const full = path.join(coversDir, path.basename(filename));
  if (fs.existsSync(full)) {
    try { fs.unlinkSync(full); } catch { /* ignore */ }
  }
}

const BOOK_INSERT_COLS = [
  'isbn', 'title', 'subtitle', 'orig_title', 'authors', 'author_country', 'author_era', 'author_birth', 'author_death',
  'translators', 'publisher', 'publish_place', 'published_date', 'pages',
  'word_count', 'price', 'list_price', 'purchase_price', 'purchase_date', 'purchase_channel', 'currency',
  'binding', 'series', 'series_no', 'language', 'category', 'genre', 'description', 'cover_file', 'cover_url', 'location', 'tags',
  'shelf_state', 'ownership', 'copy_count', 'age_min', 'age_max',
  'source', 'source_url', 'external_rating', 'external_rating_count', 'notes', 'extra', 'created_at', 'updated_at',
];

function insertBook(db, fields) {
  const now = nowISO();
  const data = {
    isbn: null, title: '', subtitle: '', orig_title: '', authors: '', author_country: '', author_era: '', author_birth: '', author_death: '',
    translators: '', publisher: '', publish_place: '', published_date: '',
    pages: null, word_count: null, price: '', list_price: null, purchase_price: null, purchase_date: '', purchase_channel: '', currency: 'CNY',
    binding: '', series: '', series_no: '', language: '', category: '', genre: '', description: '', cover_file: '', cover_url: '',
    location: '', tags: '', shelf_state: 'shelf', ownership: 'owned', copy_count: 1, age_min: null, age_max: null,
    source: 'manual', source_url: '', external_rating: null, external_rating_count: null, notes: '', extra: '{}',
    ...fields, created_at: fields.created_at || now, updated_at: now,
  };
  if (data.list_price == null && data.price) data.list_price = parsePriceFromText(data.price);
  if (data.shelf_state === 'queue') data.shelf_state = 'shelf'; // 待读队列由 reading_plans 承载
  try {
    const res = db.prepare(`INSERT INTO books(${BOOK_INSERT_COLS.join(',')}) VALUES(${BOOK_INSERT_COLS.map(() => '?').join(',')})`).run(...BOOK_INSERT_COLS.map((c) => data[c] ?? null));
    return Number(res.lastInsertRowid);
  } catch (err) {
    if (/UNIQUE constraint failed: books\.isbn/i.test(String(err.message))) {
      throw httpError(409, '这本书的 ISBN 已经在书架上了', 'DUPLICATE_ISBN');
    }
    throw err;
  }
}

/* ----------------------------- CSV 导入 ----------------------------- */

const CSV_ALIASES = {
  title: ['书名', '标题', 'title', 'name', '题名'],
  subtitle: ['副标题', 'subtitle'],
  orig_title: ['原著名', '原文书名', '原名', 'orig_title', 'original_title'],
  authors: ['作者', 'author', 'authors', '作者名'],
  author_country: ['作者国家', '作者国籍', '作者地区', 'author_country'],
  author_era: ['作者年代', '作者时代', 'author_era'],
  author_birth: ['作者生年', '出生年份', 'author_birth'],
  author_death: ['作者卒年', '逝世年份', 'author_death'],
  translators: ['译者', 'translator', 'translators'],
  isbn: ['isbn', 'isbn-13', 'isbn13', 'isbn-10', '书号'],
  publisher: ['出版社', 'publisher', '出版社/出版机构'],
  published_date: ['出版日期', '出版年', '出版时间', 'published_date', 'publish_date', 'year', 'date'],
  pages: ['页数', 'pages', 'page_count', '页码'],
  price: ['价格', '定价', 'price'],
  binding: ['装帧', 'binding'],
  series: ['丛书', '系列', 'series'],
  series_no: ['系列序号', '丛书序号', '第几册', 'series_no'],
  language: ['语言', 'language'],
  category: ['分类', '类别', 'category', '类型'],
  genre: ['风格', '体裁', 'genre', 'style'],
  age_min: ['适读年龄下限', '适龄下限', 'age_min'],
  age_max: ['适读年龄上限', '适龄上限', 'age_max'],
  location: ['位置', '书架', '存放位置', 'location', 'shelf'],
  tags: ['标签', 'tags', 'tag'],
  description: ['简介', '描述', '内容简介', 'description', 'summary'],
  cover_url: ['封面', '封面链接', '封面图', 'cover', 'cover_url', 'image'],
  external_rating: ['评分', '外部分数', 'rating', 'external_rating'],
  word_count: ['字数', '总字数', 'word_count', 'wordcount'],
  list_price: ['定价数值', '码洋', '定价金额', 'list_price'],
  purchase_price: ['实付金额', '实付价格', '实付', '购入价', '购买价格', '成交价', 'purchase_price'],
  purchase_date: ['购买日期', '购买时间', '购入日期', 'purchase_date'],
  purchase_channel: ['购买渠道', '购书渠道', '渠道', '平台', 'purchase_channel'],
  currency: ['币种', '货币', 'currency'],
  shelf_state: ['书架状态', '收藏状态', 'shelf_state'],
  ownership: ['产权来源', '来源方式', 'ownership'],
  copy_count: ['复本数', '册数', '复本册数', 'copy_count'],
  notes: ['备注', '私人备注', '藏书备注', 'notes', 'note'],
};

function normalizeHeader(h) {
  return String(h || '').trim().toLowerCase().replace(/\s+/g, '').replace(/[（(].*?[）)]/g, '');
}

function importBooksCsv(db, coversDir, csvText) {
  const rows = parseCSV(csvText);
  if (rows.length < 2) throw httpError(400, 'CSV 里没有可导入的数据行');
  const headers = rows[0].map(normalizeHeader);
  const index = {};
  for (const [field, aliases] of Object.entries(CSV_ALIASES)) {
    const idx = headers.findIndex((h) => aliases.some((a) => normalizeHeader(a) === h));
    if (idx >= 0) index[field] = idx;
  }
  if (index.title == null) throw httpError(400, 'CSV 需要包含「书名」或 title 列');
  // 动态列：自定义分类（列名「自定义分类」）与自定义字段（按字段显示名/标识匹配）
  const customCatIdx = headers.findIndex((h) => normalizeHeader('自定义分类') === h);
  const customFieldCols = listCustomFields(db).map((f) => ({
    def: f,
    idx: headers.findIndex((h) => h === normalizeHeader(f.label) || h === normalizeHeader(f.name)),
  })).filter((x) => x.idx >= 0);
  const customCatByName = new Map(listCustomCategories(db).map((c) => [c.name, c.id]));
  const result = { imported: 0, skipped: 0, failed: 0, errors: [], importedIds: [] };
  transaction(db, () => {
    for (let i = 1; i < rows.length; i += 1) {
      const row = rows[i];
      const get = (f) => (index[f] != null ? str(row[index[f]], 12000) : '');
      const title = get('title');
      if (!title) {
        result.skipped += 1;
        continue;
      }
      let isbn = null;
      const rawIsbn = get('isbn');
      if (rawIsbn) {
        const n = normalizeISBN(rawIsbn);
        if (n.valid) isbn = n.isbn13;
        else {
          result.failed += 1;
          result.errors.push(`第 ${i + 1} 行：ISBN「${rawIsbn}」无效，已跳过`);
          continue;
        }
      }
      if (isbn && db.prepare('SELECT id FROM books WHERE isbn = ?').get(isbn)) {
        result.skipped += 1;
        continue;
      }
      try {
        const fields = bookPayloadFromBody({
          title,
          subtitle: get('subtitle'),
          orig_title: get('orig_title'),
          authors: get('authors'),
          author_country: get('author_country'),
          author_era: get('author_era'),
          author_birth: get('author_birth'),
          author_death: get('author_death'),
          translators: get('translators'),
          publisher: get('publisher'),
          published_date: get('published_date'),
          pages: get('pages') || null,
          price: get('price'),
          binding: get('binding'),
          series: get('series'),
          series_no: get('series_no'),
          language: get('language'),
          category: get('category'),
          genre: get('genre'),
          ...(get('age_min') !== '' ? { age_min: get('age_min') } : {}),
          ...(get('age_max') !== '' ? { age_max: get('age_max') } : {}),
          location: get('location'),
          tags: get('tags'),
          description: get('description'),
          cover_url: get('cover_url'),
          ...(get('word_count') !== '' ? { word_count: get('word_count') } : {}),
          ...(get('list_price') !== '' ? { list_price: get('list_price') } : {}),
          ...(get('purchase_price') !== '' ? { purchase_price: get('purchase_price') } : {}),
          ...(get('purchase_date') !== '' ? { purchase_date: get('purchase_date') } : {}),
          ...(get('purchase_channel') !== '' ? { purchase_channel: get('purchase_channel') } : {}),
          ...(get('currency') !== '' ? { currency: get('currency') } : {}),
          ...(get('ownership') !== '' ? { ownership: get('ownership') } : {}),
          ...(get('copy_count') !== '' ? { copy_count: get('copy_count') } : {}),
          shelf_state: normalizeShelfState(get('shelf_state')),
          external_rating: get('external_rating') || null,
          notes: get('notes'),
          source: 'import',
          extra: {},
        });
        if (isbn) fields.isbn = isbn;
        const newId = insertBook(db, fields);
        const categoryIds = customCatIdx >= 0
          ? (row[customCatIdx] || '').split(/[,，、;；]/).map((x) => customCatByName.get(x.trim())).filter(Boolean)
          : [];
        const fieldValues = {};
        for (const col of customFieldCols) {
          const v = str(row[col.idx], 2000);
          if (v) fieldValues[col.def.name] = v;
        }
        applyBookTaxonomies(db, newId, { custom_category_ids: categoryIds, custom_fields: fieldValues });
        result.imported += 1;
        result.importedIds.push(newId);
      } catch (err) {
        result.failed += 1;
        result.errors.push(`第 ${i + 1} 行：${err.message}`);
      }
    }
  });
  return result;
}

/* ----------------------------- 备份 ----------------------------- */

const { exportBackup } = require('./backup-payload.cjs');

function restoreBackup(db, payload) {
  if (!payload || payload.app !== 'family-shelf' || !Array.isArray(payload.readers) || !Array.isArray(payload.books)) {
    throw httpError(400, '这不是有效的家藏书架备份文件');
  }
  const readers = payload.readers;
  const books = payload.books;
  const readings = Array.isArray(payload.readings) ? payload.readings : [];
  const sessions = Array.isArray(payload.sessions) ? payload.sessions : [];
  const plans = Array.isArray(payload.plans) ? payload.plans : [];
  const milestones = Array.isArray(payload.milestones) ? payload.milestones : [];
  const reviews = Array.isArray(payload.reviews) ? payload.reviews : [];
  const customCategories = Array.isArray(payload.custom_categories) ? payload.custom_categories : [];
  const bookCategories = Array.isArray(payload.book_categories) ? payload.book_categories : [];
  const customFields = Array.isArray(payload.custom_fields) ? payload.custom_fields : [];
  const bookFieldValues = Array.isArray(payload.book_field_values) ? payload.book_field_values : [];
  transaction(db, () => {
    db.exec('DELETE FROM book_categories; DELETE FROM book_field_values; DELETE FROM custom_categories; DELETE FROM custom_fields; DELETE FROM milestones; DELETE FROM reading_plans; DELETE FROM reviews; DELETE FROM sessions; DELETE FROM readings; DELETE FROM books; DELETE FROM readers; DELETE FROM settings;');
    const insReader = db.prepare('INSERT INTO readers(id, name, relation, color, emoji, birth_year, yearly_goal, is_demo, created_at) VALUES(?,?,?,?,?,?,?,?,?)');
    for (const r of readers) {
      insReader.run(Number(r.id), str(r.name, 80) || '读者', str(r.relation, 40), str(r.color, 20) || '#B4532A', str(r.emoji, 8), nullableInt(r.birth_year), nullableInt(r.yearly_goal) ?? 12, Number(r.is_demo) ? 1 : 0, r.created_at || nowISO());
    }
    const bookCols = ['id', ...BOOK_INSERT_COLS];
    const bookStmt = db.prepare(`INSERT INTO books(${bookCols.join(',')}) VALUES(${bookCols.map(() => '?').join(',')})`);
    for (const b of books) {
      const merged = {
        isbn: b.isbn || null, title: str(b.title, 300) || '未命名', subtitle: str(b.subtitle, 300), orig_title: str(b.orig_title, 300),
        authors: str(b.authors, 500), author_country: str(b.author_country, 120), author_era: str(b.author_era, 120),
        author_birth: str(b.author_birth, 60), author_death: str(b.author_death, 60), translators: str(b.translators, 500),
        publisher: str(b.publisher, 200), publish_place: str(b.publish_place, 120), published_date: str(b.published_date, 60), pages: nullableInt(b.pages),
        word_count: b.word_count ? nullableInt(b.word_count) : null,
        price: str(b.price, 60), list_price: b.list_price != null ? Number(b.list_price) : parsePriceFromText(b.price),
        purchase_price: b.purchase_price != null && b.purchase_price !== '' ? Number(b.purchase_price) : null,
        purchase_date: isValidDateStr(b.purchase_date) ? b.purchase_date : '', purchase_channel: str(b.purchase_channel, 120), currency: str(b.currency, 8) || 'CNY',
        binding: str(b.binding, 60), series: str(b.series, 200), series_no: str(b.series_no, 80), language: str(b.language, 60), category: str(b.category, 60), genre: str(b.genre, 80), description: str(b.description, 12000),
        cover_file: str(b.cover_file, 200), cover_url: str(b.cover_url, 1500), location: str(b.location, 120), tags: tagsToString(b.tags),
        shelf_state: ['shelf', 'wishlist', 'archived'].includes(b.shelf_state) ? b.shelf_state : 'shelf',
        ownership: ['owned', 'gift', 'borrowed', 'digital'].includes(b.ownership) ? b.ownership : 'owned',
        copy_count: Math.max(1, nullableInt(b.copy_count) || 1), age_min: b.age_min == null ? null : Number(b.age_min), age_max: b.age_max == null ? null : Number(b.age_max),
        source: str(b.source, 40) || 'manual', source_url: str(b.source_url, 1000), external_rating: b.external_rating == null ? null : Number(b.external_rating),
        external_rating_count: nullableInt(b.external_rating_count), notes: str(b.notes, 4000), extra: typeof b.extra === 'string' ? b.extra : JSON.stringify(b.extra || {}),
        created_at: b.created_at || nowISO(), updated_at: b.updated_at || nowISO(),
      };
      bookStmt.run(Number(b.id), ...BOOK_INSERT_COLS.map((c) => merged[c] ?? null));
    }
    const insReading = db.prepare('INSERT INTO readings(id, book_id, reader_id, status, started_at, finished_at, current_page, progress, rating, review, abandoned_at, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const validReaderIds = new Set(readers.map((r) => Number(r.id)));
    const validBookIds = new Set(books.map((b) => Number(b.id)));
    for (const r of readings) {
      if (!validBookIds.has(Number(r.book_id)) || !validReaderIds.has(Number(r.reader_id))) continue;
      const status = ['reading', 'finished', 'paused', 'abandoned'].includes(r.status) ? r.status : 'reading';
      insReading.run(Number(r.id), Number(r.book_id), Number(r.reader_id), status, r.started_at || todayStr(), r.finished_at || null, nullableInt(r.current_page) ?? 0, Number(r.progress) || 0, nullableInt(r.rating), str(r.review, 12000), status === 'abandoned' ? (r.abandoned_at || todayStr()) : null, r.created_at || nowISO(), r.updated_at || nowISO());
    }
    const insSession = db.prepare('INSERT INTO sessions(id, reading_id, date, start_time, minutes, pages_read, from_page, to_page, progress, mode, partner_reader_id, note, quote, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const readingIds = new Set(db.prepare('SELECT id FROM readings').all().map((x) => x.id));
    for (const s of sessions) {
      if (!readingIds.has(Number(s.reading_id))) continue;
      const mode = ['solo', 'together', 'audio'].includes(s.mode) ? s.mode : 'solo';
      const partnerId = s.partner_reader_id && validReaderIds.has(Number(s.partner_reader_id)) ? Number(s.partner_reader_id) : null;
      insSession.run(Number(s.id), Number(s.reading_id), s.date || todayStr(), str(s.start_time, 5), nullableInt(s.minutes) ?? 0, nullableInt(s.pages_read) ?? 0, nullableInt(s.from_page), nullableInt(s.to_page), s.progress == null ? null : Number(s.progress), mode, partnerId, str(s.note, 8000), str(s.quote, 4000), s.created_at || nowISO());
    }
    const insPlan = db.prepare('INSERT INTO reading_plans(id, kind, title, book_id, reader_id, start_date, end_date, target_pages, target_minutes, target_books, target_days, base_progress, priority, status, note, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const p of plans) {
      const kind = ['queue', 'plan', 'goal'].includes(p.kind) ? p.kind : 'plan';
      const bid = p.book_id && validBookIds.has(Number(p.book_id)) ? Number(p.book_id) : null;
      const rid = p.reader_id && validReaderIds.has(Number(p.reader_id)) ? Number(p.reader_id) : null;
      if (kind !== 'goal' && !bid) continue;
      insPlan.run(Number(p.id), kind, str(p.title, 160) || '阅读计划', bid, rid, str(p.start_date, 10), str(p.end_date, 10), p.target_pages == null ? null : nullableInt(p.target_pages), nullableInt(p.target_minutes) || 0, nullableInt(p.target_books) || 0, nullableInt(p.target_days) || 0, Number(p.base_progress) || 0, nullableInt(p.priority) || 2, ['active', 'done', 'paused', 'cancelled'].includes(p.status) ? p.status : 'active', str(p.note, 3000), p.created_at || nowISO(), p.updated_at || nowISO());
    }
    const insMilestone = db.prepare('INSERT INTO milestones(id, reader_id, book_id, date, title, category, note, created_at) VALUES(?,?,?,?,?,?,?,?)');
    for (const m of milestones) {
      if (!validReaderIds.has(Number(m.reader_id))) continue;
      insMilestone.run(Number(m.id), Number(m.reader_id), m.book_id && validBookIds.has(Number(m.book_id)) ? Number(m.book_id) : null, m.date || todayStr(), str(m.title, 120) || '成长里程碑', str(m.category, 30) || 'custom', str(m.note, 4000), m.created_at || nowISO());
    }
    const insReview = db.prepare('INSERT INTO reviews(id, period_type, start_date, end_date, reader_id, summary, highlights, next_goal, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)');
    for (const rv of reviews) {
      const rid = rv.reader_id && validReaderIds.has(Number(rv.reader_id)) ? Number(rv.reader_id) : null;
      insReview.run(Number(rv.id), str(rv.period_type, 20) || 'monthly', rv.start_date, rv.end_date, rid, str(rv.summary, 20000), str(rv.highlights, 12000), str(rv.next_goal, 12000), rv.created_at || nowISO(), rv.updated_at || nowISO());
    }
    const insCustomCat = db.prepare('INSERT INTO custom_categories(id, name, color, description, sort_order, created_at) VALUES(?,?,?,?,?,?)');
    for (const c of customCategories) {
      if (!str(c.name, 40)) continue;
      insCustomCat.run(Number(c.id), str(c.name, 40), /^#[0-9a-fA-F]{6}$/.test(String(c.color)) ? String(c.color) : '#B4532A', str(c.description, 200), nullableInt(c.sort_order) || 0, c.created_at || nowISO());
    }
    const validCatIds = new Set(customCategories.map((c) => Number(c.id)));
    const insBookCat = db.prepare('INSERT OR IGNORE INTO book_categories(book_id, category_id) VALUES(?,?)');
    for (const bc of bookCategories) {
      if (validBookIds.has(Number(bc.book_id)) && validCatIds.has(Number(bc.category_id))) insBookCat.run(Number(bc.book_id), Number(bc.category_id));
    }
    const insCustomField = db.prepare('INSERT INTO custom_fields(id, name, label, type, options, sort_order, created_at) VALUES(?,?,?,?,?,?,?)');
    for (const f of customFields) {
      const fname = str(f.name, 40);
      if (!fname) continue;
      const ftype = ['text', 'number', 'date', 'select'].includes(f.type) ? f.type : 'text';
      insCustomField.run(Number(f.id), fname, str(f.label, 60) || fname, ftype, typeof f.options === 'string' ? f.options : JSON.stringify(Array.isArray(f.options) ? f.options : []), nullableInt(f.sort_order) || 0, f.created_at || nowISO());
    }
    const validFieldIds = new Set(customFields.map((f) => Number(f.id)));
    const insFieldVal = db.prepare('INSERT INTO book_field_values(book_id, field_id, value) VALUES(?,?,?) ON CONFLICT(book_id,field_id) DO UPDATE SET value = excluded.value');
    for (const fv of bookFieldValues) {
      if (validBookIds.has(Number(fv.book_id)) && validFieldIds.has(Number(fv.field_id))) insFieldVal.run(Number(fv.book_id), Number(fv.field_id), str(fv.value, 2000));
    }
    for (const [k, v] of Object.entries(payload.settings || {})) setSetting(db, k, v);
    setSetting(db, 'family_name', str(payload.settings?.family_name, 80) || '我们的家');
    setSetting(db, 'onboarded', readers.length ? '1' : '0');
    setSetting(db, 'demo_loaded', books.some((b) => b.source === 'demo') ? '1' : '0');
  });
  return { readers: readers.length, books: books.length, readings: readings.length, sessions: sessions.length, plans: plans.length, milestones: milestones.length, reviews: reviews.length, custom_categories: customCategories.length, custom_fields: customFields.length };
}

/* ----------------------------- 创建应用 ----------------------------- */

function createApp(options = {}) {
  const dataDir = path.resolve(options.dataDir || path.join(process.cwd(), 'data'));
  const coversDir = path.resolve(options.coversDir || path.join(dataDir, 'covers'));
  const distDir = path.resolve(options.distDir || path.join(__dirname, '..', 'dist'));
  fs.mkdirSync(coversDir, { recursive: true });
  const db = openDatabase(dataDir);
  ensureMobileSettings(db);
  const fetchImpl = options.fetchImpl || fetch;
  const metaTimeoutMs = options.metadataTimeoutMs || 7500;
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '24mb' }));
  app.locals.mobilePort = 0;

  app.locals.db = db;
  app.locals.dataDir = dataDir;
  app.locals.coversDir = coversDir;

  const api = express.Router();
  // Express 4 不会自动捕获 async 处理函数抛出的错误；统一转发给错误中间件
  for (const method of ['get', 'post', 'put', 'delete', 'patch']) {
    const original = api[method].bind(api);
    api[method] = (routePath, handler) => original(routePath, (req, res, next) => {
      try {
        const result = handler(req, res, next);
        if (result && typeof result.catch === 'function') result.catch(next);
      } catch (err) {
        next(err);
      }
    });
  }

  const backupManager = createBackupManager({
    db,
    dataDir,
    makePayload: () => exportBackup(db),
    restorePayload: (payload) => restoreBackup(db, payload),
  });
  app.locals.backupManager = backupManager;
  const metadataCache = createMetadataCache(db);
  app.locals.metadataCache = metadataCache;

  // 所有写操作成功后触发及时自动备份；删除/清空/覆盖等高危操作前强制写保护快照
  const DANGEROUS_ROUTES = [
    { method: 'DELETE', re: /^\/books\/\d+$/, reason: '删除图书前保护快照' },
    { method: 'DELETE', re: /^\/readers\/\d+$/, reason: '删除读者前保护快照' },
    { method: 'POST', re: /^\/data\/reset$/, reason: '清空全部数据前保护快照' },
    { method: 'POST', re: /^\/demo\/clear$/, reason: '清除演示数据前保护快照' },
    { method: 'POST', re: /^\/import\/backup$/, reason: '导入备份覆盖前保护快照' },
    { method: 'DELETE', re: /^\/custom-categories\/\d+$/, reason: '删除自定义分类前保护快照' },
    { method: 'DELETE', re: /^\/custom-fields\/\d+$/, reason: '删除自定义字段前保护快照' },
  ];
  api.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const p = req.path || '';
    const danger = DANGEROUS_ROUTES.find((d) => d.method === req.method && d.re.test(p));
    if (danger) backupManager.beforeDangerous(danger.reason);
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        backupManager.onWrite(danger ? danger.reason : `${req.method} ${p}`);
      }
    });
    next();
  });

  /* ---------------------------- 基础信息 ---------------------------- */

  api.get('/health', (req, res) => {
    res.json({ ok: true, version: APP_VERSION, dataDir, coversDir });
  });

  api.get('/settings', (req, res) => {
    res.json({
      familyName: getSetting(db, 'family_name', '我们的家'),
      onboarded: getSetting(db, 'onboarded', '0') === '1',
      demoLoaded: getSetting(db, 'demo_loaded', '0') === '1',
      version: APP_VERSION,
      dataDir,
    });
  });

  api.put('/settings', (req, res) => {
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'familyName')) {
      const name = str(req.body.familyName, 60);
      if (!name) throw httpError(400, '家庭名称不能为空');
      setSetting(db, 'family_name', name);
    }
    res.json({ familyName: getSetting(db, 'family_name', '我们的家'), onboarded: getSetting(db, 'onboarded', '0') === '1', demoLoaded: getSetting(db, 'demo_loaded', '0') === '1', version: APP_VERSION, dataDir });
  });

  // 更新设置仅允许本机桌面访问，局域网手机端严格隔离
  api.get('/update-settings', (req, res) => {
    if (!(options.isLoopbackFn || isLoopback)(req)) throw httpError(403, '仅本机电脑可读取更新设置', 'LOCAL_ONLY');
    res.json(getUpdateSettings(db));
  });

  api.put('/update-settings', (req, res) => {
    if (!(options.isLoopbackFn || isLoopback)(req)) throw httpError(403, '仅本机电脑可修改更新设置', 'LOCAL_ONLY');
    res.json(setUpdateSettings(db, req.body || {}));
  });

  api.post('/onboarding', (req, res) => {
    const familyName = str(req.body?.familyName, 60) || '我们的家';
    const readerName = str(req.body?.readerName, 40) || '我';
    setSetting(db, 'family_name', familyName);
    let reader = db.prepare('SELECT * FROM readers WHERE name = ?').get(readerName);
    if (!reader) {
      const r = db.prepare('INSERT INTO readers(name, relation, color, emoji, birth_year, yearly_goal, is_demo, created_at) VALUES(?,?,?,?,?,?,0,?)').run(readerName, '我', '#B4532A', '📖', null, 12, nowISO());
      reader = db.prepare('SELECT * FROM readers WHERE id = ?').get(Number(r.lastInsertRowid));
    }
    setSetting(db, 'onboarded', '1');
    res.json({ ok: true, familyName, reader });
  });

  api.post('/demo/load', (req, res) => {
    const stats = seedDemo(db, coversDir);
    res.json({ ok: true, ...stats });
  });

  api.post('/demo/clear', (req, res) => {
    const stats = transaction(db, () => {
      db.prepare("DELETE FROM books WHERE source = 'demo'").run();
      db.prepare('DELETE FROM readers WHERE is_demo = 1 AND id NOT IN (SELECT DISTINCT reader_id FROM readings)').run();
      setSetting(db, 'demo_loaded', '0');
      const remaining = db.prepare('SELECT COUNT(*) AS n FROM books').get().n + db.prepare('SELECT COUNT(*) AS n FROM readers').get().n;
      if (!remaining) setSetting(db, 'onboarded', '0');
      return { remaining };
    });
    res.json({ ok: true, ...stats });
  });

  api.post('/data/reset', (req, res) => {
    if (req.body?.confirm !== 'RESET') throw httpError(400, '需要确认才能清空全部数据');
    transaction(db, () => {
      db.exec('DELETE FROM milestones; DELETE FROM reading_plans; DELETE FROM reviews; DELETE FROM sessions; DELETE FROM readings; DELETE FROM books; DELETE FROM readers; DELETE FROM settings;');
      setSetting(db, 'onboarded', '0');
      setSetting(db, 'demo_loaded', '0');
      setSetting(db, 'family_name', '我们的家');
    });
    res.json({ ok: true });
  });

  api.get('/overview', (req, res) => {
    res.json(overview(db));
  });

  /* ------------------------------ 读者 ------------------------------ */

  api.get('/readers', (req, res) => {
    res.json({ items: listReaders(db) });
  });

  function validateReaderBody(body, { partial = false } = {}) {
    const out = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);
    if (has('name') || !partial) {
      const name = str(body?.name, 40);
      if (!name) throw httpError(400, '请填写读者姓名');
      out.name = name;
    }
    if (has('relation')) out.relation = str(body.relation, 30);
    if (has('color')) out.color = /^#[0-9a-fA-F]{6}$/.test(String(body.color)) ? String(body.color) : '#B4532A';
    if (has('emoji')) out.emoji = str(body.emoji, 8);
    if (has('birth_year')) out.birth_year = nullableInt(body.birth_year);
    if (has('yearly_goal')) out.yearly_goal = clamp(nullableInt(body.yearly_goal) ?? 12, 0, 999);
    return out;
  }

  api.post('/readers', (req, res) => {
    const data = validateReaderBody(req.body);
    const full = { relation: '', color: '#B4532A', emoji: '', birth_year: null, yearly_goal: 12, ...data };
    const r = db.prepare('INSERT INTO readers(name, relation, color, emoji, birth_year, yearly_goal, is_demo, created_at) VALUES(?,?,?,?,?,?,0,?)')
      .run(full.name, full.relation, full.color, full.emoji, full.birth_year, full.yearly_goal, nowISO());
    const item = listReaders(db).find((x) => x.id === Number(r.lastInsertRowid));
    res.status(201).json({ item });
  });

  api.put('/readers/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM readers WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '读者不存在');
    const data = validateReaderBody(req.body, { partial: true });
    const keys = Object.keys(data);
    if (keys.length) {
      db.prepare(`UPDATE readers SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => data[k]), id);
    }
    const item = listReaders(db).find((x) => x.id === id);
    res.json({ item });
  });

  api.delete('/readers/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM readers WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '读者不存在');
    db.prepare('DELETE FROM readers WHERE id = ?').run(id);
    if (db.prepare('SELECT COUNT(*) AS n FROM readers').get().n === 0) setSetting(db, 'onboarded', '0');
    res.json({ ok: true });
  });

  /* ------------------------------ 图书 ------------------------------ */

  api.get('/books', (req, res) => {
    res.json(listBooks(db, req.query));
  });

  /** 手机扫码后第一步查重：已收录则直接返回书目摘要，避免重复录入。 */
  api.get('/books/check-isbn', (req, res) => {
    const norm = normalizeISBN(str(req.query.isbn, 40));
    if (!norm.valid) throw httpError(400, norm.reason || 'ISBN 格式不正确', 'INVALID_ISBN');
    const match = db.prepare('SELECT id FROM books WHERE isbn = ?').get(norm.isbn13);
    const dto = match ? buildBookDtos(db, [match.id])[0] : null;
    if (!dto) return res.json({ exists: false, isbn: norm.isbn13, isbn10: norm.isbn10, book: null });
    res.json({
      exists: true,
      isbn: norm.isbn13,
      isbn10: norm.isbn10,
      book: {
        id: dto.id, title: dto.title, subtitle: dto.subtitle, authors: dto.authors,
        publisher: dto.publisher, published_date: dto.published_date, isbn: dto.isbn,
        shelf_state: dto.shelf_state, shelf_state_label: SHELF_STATE_LABEL[dto.shelf_state] || dto.shelf_state,
        ownership: dto.ownership, copy_count: dto.copy_count, cover_endpoint: dto.cover_endpoint,
        created_at: dto.created_at, reading_count: dto.reading_count, finished_count: dto.finished_count,
        total_minutes: dto.total_minutes, notes: dto.notes || '',
      },
    });
  });

  api.get('/books/:id', (req, res) => {
    const id = Number(req.params.id);
    const book = buildBookDtos(db, [id])[0];
    if (!book) throw httpError(404, '图书不存在');
    const rRows = db.prepare('SELECT id FROM readings WHERE book_id = ?').all(id).map((r) => r.id);
    const ctx = buildReadingContext(db, rRows);
    const readings = db.prepare('SELECT * FROM readings WHERE book_id = ? ORDER BY (status = \'reading\') DESC, started_at DESC, id DESC').all(id)
      .map((r) => buildReadingDto(db, r, ctx));
    res.json({ item: { ...book, readings } });
  });

  api.get('/books/:id/cover', (req, res) => {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!row) throw httpError(404, '图书不存在');
    if (row.cover_file) {
      const file = path.join(coversDir, path.basename(row.cover_file));
      if (fs.existsSync(file)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return res.sendFile(file);
      }
    }
    const svg = fallbackCover({ title: row.title, authors: row.authors });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(svg);
  });

  async function prepareCover(fields, body, coversDir, prefix) {
    // 上传的 base64 优先；否则尝试下载 cover_url；失败保留远程 URL 供记录，前端走生成封面
    if (body?.cover_data) {
      fields.cover_file = saveCoverDataUrl(body.cover_data, coversDir, prefix);
    } else if (fields.cover_url) {
      const file = await downloadCover(fields.cover_url, coversDir, prefix, { fetchImpl, timeoutMs: 9000 });
      if (file) fields.cover_file = file;
    }
  }

  api.post('/books', async (req, res) => {
    const body = req.body || {};
    const fields = bookPayloadFromBody(body);
    if (!fields.title) throw httpError(400, '书名不能为空');
    if (fields.age_min != null && fields.age_max != null && fields.age_min > fields.age_max) throw httpError(400, '适读年龄下限不能大于上限');
    await prepareCover(fields, body, coversDir, 'cover');
    const id = transaction(db, () => {
      const newId = insertBook(db, fields);
      applyBookTaxonomies(db, newId, body);
      return newId;
    });
    const item = buildBookDtos(db, [id])[0];
    res.status(201).json({ item });
  });

  api.put('/books/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '图书不存在');
    const body = req.body || {};
    const fields = bookPayloadFromBody(body, { partial: true });
    if (Object.prototype.hasOwnProperty.call(fields, 'title') && !fields.title) throw httpError(400, '书名不能为空');
    const mergedAgeMin = Object.prototype.hasOwnProperty.call(fields, 'age_min') ? fields.age_min : existing.age_min;
    const mergedAgeMax = Object.prototype.hasOwnProperty.call(fields, 'age_max') ? fields.age_max : existing.age_max;
    if (mergedAgeMin != null && mergedAgeMax != null && Number(mergedAgeMin) > Number(mergedAgeMax)) throw httpError(400, '适读年龄下限不能大于上限');
    const oldCover = existing.cover_file;
    let newCover = oldCover;
    if (body.cover_data) {
      newCover = saveCoverDataUrl(body.cover_data, coversDir, 'cover');
      fields.cover_file = newCover;
    } else if (fields.cover_url && fields.cover_url !== existing.cover_url) {
      const file = await downloadCover(fields.cover_url, coversDir, 'cover', { fetchImpl, timeoutMs: 9000 });
      newCover = file || oldCover;
      fields.cover_file = newCover;
    } else if (body.remove_cover) {
      newCover = '';
      fields.cover_file = '';
      fields.cover_url = '';
    }
    fields.updated_at = nowISO();
    const keys = Object.keys(fields);
    try {
      transaction(db, () => {
        if (keys.length) db.prepare(`UPDATE books SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), id);
        applyBookTaxonomies(db, id, body);
      });
    } catch (err) {
      if (/UNIQUE constraint failed: books\.isbn/i.test(String(err.message))) throw httpError(409, '这个 ISBN 已被另一本书使用', 'DUPLICATE_ISBN');
      throw err;
    }
    if (oldCover && oldCover !== newCover) removeCoverFile(coversDir, oldCover);
    const item = buildBookDtos(db, [id])[0];
    res.json({ item });
  });

  api.delete('/books/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '图书不存在');
    db.prepare('DELETE FROM books WHERE id = ?').run(id);
    removeCoverFile(coversDir, existing.cover_file);
    res.json({ ok: true });
  });

  api.post('/books/:id/refresh-metadata', async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '图书不存在');
    if (!existing.isbn) throw httpError(400, '这本书还没有 ISBN，无法在线补全');
    let result;
    try {
      result = await metadataCache.resolve(existing.isbn, () => lookupByISBN(existing.isbn, { fetchImpl, timeoutMs: metaTimeoutMs }));
    } catch (err) {
      throw httpError(err.status || 502, err.message || '元数据查询失败');
    }
    if (!result.found) {
      return res.status(404).json({ error: '暂时没有查到这本书的元数据', providers: result.providers });
    }
    const m = result.book;
    const updates = {
      subtitle: m.subtitle || existing.subtitle,
      orig_title: m.orig_title || existing.orig_title,
      authors: m.authors || existing.authors,
      author_country: m.author_country || existing.author_country,
      author_era: m.author_era || existing.author_era,
      author_birth: m.author_birth || existing.author_birth,
      author_death: m.author_death || existing.author_death,
      translators: m.translators || existing.translators,
      publisher: m.publisher || existing.publisher,
      publish_place: m.publish_place || existing.publish_place,
      published_date: m.published_date || existing.published_date,
      pages: m.pages || existing.pages,
      price: m.price || existing.price,
      binding: m.binding || existing.binding,
      series: m.series || existing.series,
      series_no: m.series_no || existing.series_no,
      language: m.language || existing.language,
      category: m.category || existing.category,
      genre: m.genre || existing.genre,
      description: m.description && m.description.length >= 20 ? m.description : (existing.description || m.description),
      source: m.source || existing.source,
      source_url: m.source_url || existing.source_url,
      external_rating: m.external_rating ?? existing.external_rating,
      external_rating_count: m.external_rating_count ?? existing.external_rating_count,
      extra: JSON.stringify({ ...parseJSON(existing.extra, {}), ...(m.extra || {}) }),
      updated_at: nowISO(),
    };
    if (m.cover_url && (!existing.cover_file || String(existing.cover_file).startsWith('demo-'))) {
      const file = await downloadCover(m.cover_url, coversDir, 'cover', { fetchImpl, timeoutMs: 9000 });
      if (file) {
        if (existing.cover_file) removeCoverFile(coversDir, existing.cover_file);
        updates.cover_file = file;
        updates.cover_url = m.cover_url;
      }
    }
    const keys = Object.keys(updates);
    db.prepare(`UPDATE books SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => updates[k]), id);
    const item = buildBookDtos(db, [id])[0];
    res.json({ item, providers: result.providers });
  });

  /* --------------------------- 元数据查询 --------------------------- */

  api.get('/metadata/isbn/:isbn', async (req, res) => {
    let result;
    try {
      result = await metadataCache.resolve(req.params.isbn, () => lookupByISBN(req.params.isbn, { fetchImpl, timeoutMs: metaTimeoutMs }));
    } catch (err) {
      throw httpError(err.status || 500, err.message || 'ISBN 查询失败', err.code);
    }
    let existingBookId = null;
    if (result.found && result.isbn) {
      const existing = db.prepare('SELECT id FROM books WHERE isbn = ?').get(result.isbn);
      if (existing) existingBookId = existing.id;
    }
    res.json({ ...result, existingBookId });
  });

  api.get('/metadata/author-hint', (req, res) => {
    const name = str(req.query.name, 300);
    if (!name) throw httpError(400, '请输入作者名');
    res.json({
      ...inferAuthorHints(name),
      countries: ['中国', '日本', '英国', '美国', '法国', '德国', '俄国', '丹麦', '意大利', '西班牙', '以色列', '印度', '韩国', '加拿大', '澳大利亚', '其他'],
      eras: ['先秦', '汉代', '唐代', '宋代', '元末明初', '明代', '清代', '近现代', '19世纪', '20世纪', '当代', '其他'],
    });
  });

  api.get('/metadata/search', async (req, res) => {
    const q = str(req.query.q, 120);
    if (!q) throw httpError(400, '请输入书名、作者或 ISBN');
    const result = await searchBooks(q, { fetchImpl, timeoutMs: metaTimeoutMs });
    const items = result.results.map((r) => {
      const ex = r.isbn ? db.prepare('SELECT id FROM books WHERE isbn = ?').get(r.isbn) : null;
      return { ...r, existingBookId: ex ? ex.id : null };
    });
    res.json({ ...result, results: items });
  });

  /* ---------------------------- 阅读记录 ---------------------------- */

  api.get('/readings', (req, res) => {
    res.json({ items: listReadings(db, req.query) });
  });

  api.get('/readings/:id', (req, res) => {
    const item = getReadingDto(db, Number(req.params.id));
    if (!item) throw httpError(404, '阅读记录不存在');
    res.json({ item });
  });

  function parseRatingValue(v) {
    const n = nullableInt(v);
    if (n != null && (n < 1 || n > 5)) throw httpError(400, '评分应为 1 到 5 星');
    return n;
  }

  function parseModeValue(v, fallback = 'solo') {
    const s = str(v, 20);
    if (!s) return fallback;
    if (!['solo', 'together', 'audio'].includes(s)) throw httpError(400, '阅读方式应为自主阅读、亲子共读或听书');
    return s;
  }

  function checkSessionDate(raw) {
    if (raw == null || raw === '') return todayStr();
    if (!isValidDateStr(raw)) throw httpError(400, '日期格式应为 YYYY-MM-DD，请检查日期是否真实存在');
    if (raw > todayStr()) throw httpError(400, '阅读场次的日期不能晚于今天');
    return raw;
  }

  api.post('/readings', (req, res) => {
    const body = req.body || {};
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(Number(body.book_id));
    if (!book) throw httpError(404, '图书不存在');
    const reader = db.prepare('SELECT * FROM readers WHERE id = ?').get(Number(body.reader_id));
    if (!reader) throw httpError(404, '读者不存在');
    if (body.started_at && !isValidDateStr(body.started_at)) throw httpError(400, '开始日期格式应为 YYYY-MM-DD');
    const startedAt = body.started_at || todayStr();
    if (startedAt > todayStr()) throw httpError(400, '开始阅读的日期不能晚于今天');
    if (body.finished_at && !isValidDateStr(body.finished_at)) throw httpError(400, '读完日期格式应为 YYYY-MM-DD');

    let progress = clamp(Number(body.progress) || 0, 0, 100);
    let status = ['reading', 'finished', 'paused'].includes(body.status) ? body.status : 'reading';
    const active = db.prepare("SELECT * FROM readings WHERE book_id = ? AND reader_id = ? AND status IN ('reading','paused')").get(book.id, reader.id);
    if (active) {
      return res.status(409).json({
        error: `${reader.name} 已经在读《${book.title}》了，请继续记录，或先结束这一次阅读再开始新的一次。`,
        code: 'ACTIVE_READING_EXISTS',
        existingReadingId: active.id,
      });
    }
    if (progress >= 100 || status === 'finished') {
      status = 'finished';
      progress = 100;
    }
    const currentPage = body.current_page != null ? clamp(nullableInt(body.current_page) ?? 0, 0, 99999) : Math.round((progress / 100) * (book.pages || 0));
    const rating = body.rating == null ? null : parseRatingValue(body.rating);
    const review = str(body.review, 12000);
    const now = nowISO();
    const finishedAt = status === 'finished' ? (body.finished_at || (startedAt > todayStr() ? todayStr() : startedAt)) : null;
    if (finishedAt && finishedAt < startedAt) throw httpError(400, '读完日期不能早于开始日期');
    const r = db.prepare('INSERT INTO readings(book_id, reader_id, status, started_at, finished_at, current_page, progress, rating, review, abandoned_at, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(book.id, reader.id, status, startedAt, finishedAt, status === 'finished' && book.pages ? book.pages : currentPage, progress, rating, review, null, now, now);
    res.status(201).json({ item: getReadingDto(db, Number(r.lastInsertRowid)) });
  });

  api.put('/readings/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM readings WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '阅读记录不存在');
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(existing.book_id);
    const body = req.body || {};
    const updates = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    if (has('started_at')) {
      if (!isValidDateStr(body.started_at)) throw httpError(400, '开始日期格式应为 YYYY-MM-DD');
      updates.started_at = body.started_at;
    }
    if (has('progress')) updates.progress = clamp(Number(body.progress) || 0, 0, 100);
    if (has('current_page')) updates.current_page = clamp(nullableInt(body.current_page) ?? 0, 0, 99999);
    if (has('rating')) updates.rating = parseRatingValue(body.rating);
    if (has('review')) updates.review = str(body.review, 12000);

    if (has('status')) {
      const s = body.status;
      if (!['reading', 'finished', 'paused', 'abandoned'].includes(s)) throw httpError(400, '阅读状态无效');
      updates.status = s;
      if (s === 'finished') {
        updates.finished_at = body.finished_at && isValidDateStr(body.finished_at) ? body.finished_at : (existing.finished_at || todayStr());
        updates.progress = 100;
        if (book.pages) updates.current_page = book.pages;
        updates.abandoned_at = null;
      } else if (s === 'reading' || s === 'paused') {
        updates.finished_at = null;
        updates.abandoned_at = null;
        const targetP = updates.progress ?? existing.progress;
        if (existing.status === 'finished' && targetP >= 100) {
          const lastPartial = db.prepare('SELECT progress, to_page FROM sessions WHERE reading_id = ? AND (progress < 100 OR (to_page IS NOT NULL AND to_page < ?)) ORDER BY date DESC, id DESC LIMIT 1').get(id, book.pages || 999999);
          if (lastPartial) {
            updates.progress = lastPartial.progress != null ? lastPartial.progress : (book.pages ? Math.round(lastPartial.to_page / book.pages * 1000) / 10 : 0);
            if (lastPartial.to_page != null) updates.current_page = lastPartial.to_page;
          } else {
            updates.progress = book.pages ? Math.min(95, Math.max(1, Math.round(((existing.current_page || 0) / book.pages) * 100))) : 95;
          }
        }
      } else if (s === 'abandoned') {
        updates.finished_at = null;
        updates.abandoned_at = body.abandoned_at && isValidDateStr(body.abandoned_at) ? body.abandoned_at : todayStr();
      }
    } else if (has('finished_at')) {
      if (body.finished_at && !isValidDateStr(body.finished_at)) throw httpError(400, '读完日期格式应为 YYYY-MM-DD');
      updates.finished_at = body.finished_at || null;
    }

    const finalStart = updates.started_at || existing.started_at;
    const finalFinish = updates.finished_at !== undefined ? updates.finished_at : existing.finished_at;
    if (finalFinish && finalFinish < finalStart) throw httpError(400, '读完日期不能早于开始日期');

    updates.updated_at = nowISO();
    const keys = Object.keys(updates);
    db.prepare(`UPDATE readings SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => updates[k]), id);
    res.json({ item: getReadingDto(db, id) });
  });

  api.delete('/readings/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id FROM readings WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '阅读记录不存在');
    db.prepare('DELETE FROM readings WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  /* ---------------------------- 阅读场次 ---------------------------- */

  function applySessionToReading(reading, book, { date, progress, toPage, finish }) {
    const now = nowISO();
    let newProgress = progress;
    if (newProgress == null && toPage != null && book.pages) newProgress = clamp(Math.round((toPage / book.pages) * 1000) / 10, 0, 100);
    if (newProgress == null) newProgress = reading.progress || 0;
    newProgress = clamp(newProgress, 0, 100);
    const newPage = toPage != null ? clamp(toPage, 0, 99999) : (book.pages ? Math.round((newProgress / 100) * book.pages) : (reading.current_page || 0));
    const shouldFinish = Boolean(finish) || newProgress >= 100;

    if (reading.status === 'finished' && !shouldFinish) {
      // 已读完的书补记摘抄/感想：不改变原读完状态与读完日期
      db.prepare('UPDATE readings SET updated_at = ? WHERE id = ?').run(now, reading.id);
      return reading.progress || 100;
    }

    const status = shouldFinish ? 'finished' : ((reading.status === 'paused' || reading.status === 'abandoned') ? 'reading' : reading.status);
    const nextProgress = shouldFinish ? 100 : Math.max(reading.progress || 0, newProgress);
    const nextPage = shouldFinish && book.pages ? book.pages : Math.max(reading.current_page || 0, newPage || 0);
    const finishedAt = shouldFinish ? (reading.status === 'finished' && reading.finished_at ? reading.finished_at : date) : null;
    db.prepare('UPDATE readings SET progress = ?, current_page = ?, status = ?, finished_at = ?, abandoned_at = NULL, updated_at = ? WHERE id = ?')
      .run(nextProgress, nextPage, status, finishedAt, now, reading.id);
    return nextProgress;
  }

  function sessionProgressPayload(s, book) {
    const p = s.progress != null ? s.progress : (s.to_page != null && book.pages ? Math.round((s.to_page / book.pages) * 1000) / 10 : null);
    if (p == null) return null;
    const page = s.to_page != null ? s.to_page : (book.pages ? Math.round((p / 100) * book.pages) : null);
    return { p: clamp(p, 0, 100), page };
  }

  function syncReadingFromLatestSession(readingId, { resetWhenEmpty = false } = {}) {
    const reading = db.prepare('SELECT * FROM readings WHERE id = ?').get(readingId);
    if (!reading || reading.status === 'finished') return;
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(reading.book_id);
    const rows = db.prepare('SELECT * FROM sessions WHERE reading_id = ? ORDER BY date DESC, id DESC').all(readingId);
    const latestWithProgress = rows.map((s) => sessionProgressPayload(s, book)).find(Boolean);
    if (latestWithProgress) {
      db.prepare('UPDATE readings SET progress = ?, current_page = COALESCE(?, current_page), updated_at = ? WHERE id = ?')
        .run(latestWithProgress.p, latestWithProgress.page, nowISO(), readingId);
    } else if (resetWhenEmpty) {
      db.prepare('UPDATE readings SET progress = 0, current_page = 0, updated_at = ? WHERE id = ?').run(nowISO(), readingId);
    }
  }

  api.post('/readings/:id/sessions', (req, res) => {
    const id = Number(req.params.id);
    const reading = db.prepare('SELECT * FROM readings WHERE id = ?').get(id);
    if (!reading) throw httpError(404, '阅读记录不存在');
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(reading.book_id);
    const body = req.body || {};
    const date = checkSessionDate(body.date);
    const minutes = nullableInt(body.minutes);
    if (minutes == null || minutes < 1 || minutes > 1440) throw httpError(400, '阅读时长应为 1–1440 分钟');
    const startTime = /^\d{1,2}:\d{2}$/.test(String(body.start_time || '')) ? String(body.start_time).padStart(5, '0') : '';
    const fromInput = nullableInt(body.from_page);
    const toPage = nullableInt(body.to_page);
    if (fromInput != null && fromInput < 0) throw httpError(400, '起始页码不能小于 0');
    if (toPage != null && toPage < 0) throw httpError(400, '读至页码不能小于 0');
    if (toPage != null && book.pages && toPage > book.pages) throw httpError(400, `页码不能超过这本书的 ${book.pages} 页`);
    const fromPage = fromInput != null ? fromInput : (toPage != null ? (reading.current_page || 0) : null);
    if (fromPage != null && toPage != null && toPage < fromPage) throw httpError(400, '读至页码不能小于起始页码（重读请新开一次阅读）');

    let progress = body.progress === '' || body.progress == null ? null : clamp(Number(body.progress), 0, 100);
    if (progress == null && toPage != null && book.pages) progress = clamp(Math.round((toPage / book.pages) * 1000) / 10, 0, 100);
    let pagesRead = nullableInt(body.pages_read);
    if (pagesRead == null) {
      if (fromPage != null && toPage != null) pagesRead = toPage - fromPage;
      else if (progress != null && book.pages) pagesRead = Math.max(0, Math.round(((progress - (reading.progress || 0)) / 100) * book.pages));
      else pagesRead = 0;
    }
    if (pagesRead < 0 || pagesRead > 100000) throw httpError(400, '阅读页数应在 0–100000 之间');
    pagesRead = clamp(pagesRead, 0, 100000);

    const mode = parseModeValue(body.mode);
    let partnerId = body.partner_reader_id ? Number(body.partner_reader_id) : null;
    if (partnerId) {
      if (!db.prepare('SELECT id FROM readers WHERE id = ?').get(partnerId)) throw httpError(400, '共读搭档不存在');
      if (partnerId === reading.reader_id) partnerId = null;
    }
    const note = str(body.note, 8000);
    const quote = str(body.quote, 4000);
    const now = nowISO();
    let sessionId = null;
    transaction(db, () => {
      const r = db.prepare('INSERT INTO sessions(reading_id, date, start_time, minutes, pages_read, from_page, to_page, progress, mode, partner_reader_id, note, quote, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, date, startTime, minutes, pagesRead, fromPage, toPage, progress, mode, partnerId, note, quote, now);
      sessionId = Number(r.lastInsertRowid);
      applySessionToReading(reading, book, { date, progress, toPage, finish: Boolean(body.finish) });
      // 补记更早日期场次时不让当前进度倒退；若最新进度字段更新则保持一致
      syncReadingFromLatestSession(id);
      if (body.finish || (progress != null && progress >= 100)) {
        const latestReading = db.prepare('SELECT * FROM readings WHERE id = ?').get(id);
        if (latestReading.status !== 'finished') applySessionToReading(latestReading, book, { date, progress: 100, toPage: book.pages, finish: true });
      }
    });
    res.status(201).json({ item: getReadingDto(db, id), sessionId });
  });

  api.put('/sessions/:id', (req, res) => {
    const sid = Number(req.params.id);
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid);
    if (!session) throw httpError(404, '阅读场次不存在');
    const reading = db.prepare('SELECT * FROM readings WHERE id = ?').get(session.reading_id);
    const book = db.prepare('SELECT * FROM books WHERE id = ?').get(reading.book_id);
    const body = req.body || {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    const updates = {};
    if (has('date')) updates.date = checkSessionDate(body.date);
    if (has('start_time')) updates.start_time = /^\d{1,2}:\d{2}$/.test(String(body.start_time || '')) ? String(body.start_time).padStart(5, '0') : '';
    if (has('minutes')) {
      const m = nullableInt(body.minutes);
      if (m == null || m < 1 || m > 1440) throw httpError(400, '阅读时长应为 1–1440 分钟');
      updates.minutes = m;
    }
    if (has('from_page')) {
      updates.from_page = body.from_page === '' || body.from_page == null ? null : nullableInt(body.from_page);
      if (updates.from_page != null && updates.from_page < 0) throw httpError(400, '起始页码不能小于 0');
    }
    if (has('to_page')) {
      updates.to_page = body.to_page === '' || body.to_page == null ? null : nullableInt(body.to_page);
      if (updates.to_page != null && updates.to_page < 0) throw httpError(400, '读至页码不能小于 0');
      if (updates.to_page != null && book.pages && updates.to_page > book.pages) throw httpError(400, `页码不能超过这本书的 ${book.pages} 页`);
    }
    if (has('progress')) updates.progress = body.progress === '' || body.progress == null ? null : clamp(Number(body.progress), 0, 100);
    if (has('mode')) updates.mode = parseModeValue(body.mode);
    if (has('partner_reader_id')) {
      let pid = body.partner_reader_id ? Number(body.partner_reader_id) : null;
      if (pid) {
        if (!db.prepare('SELECT id FROM readers WHERE id = ?').get(pid)) throw httpError(400, '共读搭档不存在');
        if (pid === reading.reader_id) pid = null;
      }
      updates.partner_reader_id = pid;
    }
    if (has('note')) updates.note = str(body.note, 8000);
    if (has('quote')) updates.quote = str(body.quote, 4000);

    if (!has('pages_read') && (has('to_page') || has('progress') || has('from_page'))) {
      const newTo = updates.to_page !== undefined ? updates.to_page : session.to_page;
      const newFrom = updates.from_page !== undefined ? updates.from_page : session.from_page;
      const newProg = updates.progress !== undefined ? updates.progress : session.progress;
      if (newTo != null) {
        updates.pages_read = Math.max(0, newFrom != null ? newTo - newFrom : (session.pages_read || 0));
        if (newFrom == null) updates.from_page = Math.max(0, newTo - updates.pages_read);
      } else if (newProg != null && book.pages) {
        updates.pages_read = Math.max(0, Math.round((newProg - (reading.progress || 0)) / 100 * book.pages));
      }
    }
    if (has('pages_read')) updates.pages_read = clamp(nullableInt(body.pages_read) ?? 0, 0, 100000);

    const keys = Object.keys(updates);
    if (keys.length) db.prepare(`UPDATE sessions SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => updates[k]), sid);
    syncReadingFromLatestSession(reading.id);
    res.json({ item: getReadingDto(db, reading.id) });
  });

  api.delete('/sessions/:id', (req, res) => {
    const sid = Number(req.params.id);
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid);
    if (!session) throw httpError(404, '阅读场次不存在');
    const reading = db.prepare('SELECT * FROM readings WHERE id = ?').get(session.reading_id);
    transaction(db, () => {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
      syncReadingFromLatestSession(reading.id, { resetWhenEmpty: true });
    });
    res.json({ item: getReadingDto(db, reading.id) });
  });

  /* ------------------------------ 笔记 ------------------------------ */

  api.get('/notes', (req, res) => {
    res.json(listNotes(db, req.query));
  });

  /* ------------------------------ 分析 ------------------------------ */

  api.get('/analytics', (req, res) => {
    const today = todayStr();
    const preset = str(req.query.range, 20) || '30d';
    let from = str(req.query.from, 10);
    let to = str(req.query.to, 10);
    if (!(from && to)) {
      if (preset === '7d') { from = addDays(today, -6); to = today; }
      else if (preset === '90d') { from = addDays(today, -89); to = today; }
      else if (preset === 'year') { from = `${today.slice(0, 4)}-01-01`; to = today; }
      else if (preset === 'all') {
        const minS = db.prepare('SELECT MIN(date) AS d FROM sessions').get()?.d;
        const minR = db.prepare('SELECT MIN(started_at) AS d FROM readings').get()?.d;
        const candidates = [minS, minR].filter(Boolean).sort();
        from = candidates[0] || addDays(today, -89);
        to = today;
      } else { from = addDays(today, -29); to = today; }
    }
    if (!isValidDateStr(from) || !isValidDateStr(to)) throw httpError(400, '日期格式应为 YYYY-MM-DD');
    if (from > to) throw httpError(400, '开始日期不能晚于结束日期');
    if (Number(to.slice(0, 4)) - Number(from.slice(0, 4)) > 10) throw httpError(400, '单次分析范围请控制在 10 年以内');
    const readerId = req.query.readerId ? Number(req.query.readerId) : null;
    if (readerId && !db.prepare('SELECT id FROM readers WHERE id = ?').get(readerId)) throw httpError(404, '读者不存在');
    const result = computeAnalytics(db, { readerId, from, to });
    res.json(result);
  });

  /* --------------------------- 分类体系与自定义字段 --------------------------- */

  api.get('/taxonomy', (req, res) => {
    res.json({
      ...taxonomyVocab(),
      customCategories: listCustomCategories(db),
      customFields: listCustomFields(db),
    });
  });

  api.get('/custom-categories', (req, res) => {
    res.json({ items: listCustomCategories(db) });
  });

  api.post('/custom-categories', (req, res) => {
    const data = validateCategoryBody(req.body || {});
    try {
      const r = db.prepare('INSERT INTO custom_categories(name, color, description, sort_order, created_at) VALUES(?,?,?,?,?)')
        .run(data.name, data.color, data.description, data.sort_order, nowISO());
      res.status(201).json({ item: listCustomCategories(db).find((c) => c.id === Number(r.lastInsertRowid)) });
    } catch (err) {
      if (/UNIQUE constraint failed/i.test(String(err.message))) throw httpError(409, '已有同名自定义分类');
      throw err;
    }
  });

  api.put('/custom-categories/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM custom_categories WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '自定义分类不存在');
    const data = validateCategoryBody(req.body || {}, existing);
    try {
      db.prepare('UPDATE custom_categories SET name = ?, color = ?, description = ?, sort_order = ? WHERE id = ?')
        .run(data.name, data.color, data.description, data.sort_order, id);
      res.json({ item: listCustomCategories(db).find((c) => c.id === id) });
    } catch (err) {
      if (/UNIQUE constraint failed/i.test(String(err.message))) throw httpError(409, '已有同名自定义分类');
      throw err;
    }
  });

  api.delete('/custom-categories/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM custom_categories WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '自定义分类不存在');
    db.prepare('DELETE FROM custom_categories WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  api.get('/custom-fields', (req, res) => {
    res.json({ items: listCustomFields(db) });
  });

  api.post('/custom-fields', (req, res) => {
    const data = validateFieldBody(req.body || {});
    try {
      const r = db.prepare('INSERT INTO custom_fields(name, label, type, options, sort_order, created_at) VALUES(?,?,?,?,?,?)')
        .run(data.name, data.label, data.type, data.options, data.sort_order, nowISO());
      res.status(201).json({ item: listCustomFields(db).find((f) => f.id === Number(r.lastInsertRowid)) });
    } catch (err) {
      if (/UNIQUE constraint failed/i.test(String(err.message))) throw httpError(409, '已有同名自定义字段');
      throw err;
    }
  });

  api.put('/custom-fields/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM custom_fields WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '自定义字段不存在');
    const data = validateFieldBody(req.body || {}, existing);
    try {
      db.prepare('UPDATE custom_fields SET name = ?, label = ?, type = ?, options = ?, sort_order = ? WHERE id = ?')
        .run(data.name, data.label, data.type, data.options, data.sort_order, id);
      res.json({ item: listCustomFields(db).find((f) => f.id === id) });
    } catch (err) {
      if (/UNIQUE constraint failed/i.test(String(err.message))) throw httpError(409, '已有同名自定义字段');
      throw err;
    }
  });

  api.delete('/custom-fields/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM custom_fields WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '自定义字段不存在');
    db.prepare('DELETE FROM custom_fields WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  /* --------------------------- 自动备份与数据安全 --------------------------- */

  api.get('/backups', (req, res) => {
    res.json(backupManager.status());
  });

  api.put('/backups/settings', (req, res) => {
    const body = req.body || {};
    if (Object.prototype.hasOwnProperty.call(body, 'enabled')) setSetting(db, 'auto_backup_enabled', body.enabled ? '1' : '0');
    if (Object.prototype.hasOwnProperty.call(body, 'keep')) {
      const n = Number(body.keep);
      if (!Number.isInteger(n) || n < 1 || n > 200) throw httpError(400, '自动备份保留份数应为 1–200 的整数');
      setSetting(db, 'auto_backup_keep', String(n));
    }
    res.json(backupManager.status());
  });

  api.post('/backups/run', (req, res) => {
    const kind = ['auto', 'manual', 'before'].includes(req.body?.kind) ? req.body.kind : 'manual';
    const result = backupManager.runBackup(kind, str(req.body?.reason, 120) || '手动备份');
    res.json({ ok: true, ...result });
  });

  api.post('/backups/:name/restore', (req, res) => {
    const result = backupManager.restore(req.params.name);
    res.json({ ok: true, ...result });
  });

  api.delete('/backups/:name', (req, res) => {
    if (!backupManager.remove(req.params.name)) throw httpError(404, '备份文件不存在');
    res.json({ ok: true });
  });

  api.get('/backups/:name/download', (req, res) => {
    const full = backupManager.getPath(req.params.name);
    if (!full || !fs.existsSync(full)) throw httpError(404, '备份文件不存在');
    res.download(full, path.basename(full));
  });

  /* --------------------------- 导入导出 --------------------------- */

  api.get('/export/backup', (req, res) => {
    const backup = exportBackup(db);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="family-shelf-backup-${todayStr()}.json"`);
    res.send(JSON.stringify(backup, null, 2));
  });

  api.post('/import/backup', (req, res) => {
    const payload = req.body?.data || req.body;
    const result = restoreBackup(db, payload);
    res.json({ ok: true, ...result });
  });

  api.get('/export/books.csv', (req, res) => {
    const books = buildBookDtos(db);
    const fieldDefs = listCustomFields(db);
    const header = ['书名', '副标题', '原著名', '作者', '作者国家', '作者年代', '作者生年', '作者卒年', '译者', 'ISBN', '出版社', '出版日期', '页数', '价格', '装帧', '丛书', '系列序号', '语言', '分类', '风格', '自定义分类', '位置', '标签', '简介', '备注', '阅读次数', '读完次数', '累计阅读分钟', '评分', '来源', '添加时间',
      '字数', '定价数值', '实付金额', '购买日期', '购买渠道', '币种', '复本数', '书架状态', '产权来源', '适读年龄下限', '适读年龄上限', ...fieldDefs.map((f) => f.label)];
    const rows = [header, ...books.map((b) => [
      b.title, b.subtitle, b.orig_title || '', b.authors, b.author_country || '', b.author_era || '', b.author_birth || '', b.author_death || '', b.translators, b.isbn || '', b.publisher, b.published_date, b.pages ?? '', b.price, b.binding,
      b.series || '', b.series_no || '', b.language, b.category, b.genre || '', (b.custom_categories || []).map((c) => c.name).join('、'), b.location, b.tags.join('、'), b.description, b.notes || '', b.reading_count, b.finished_count, b.total_minutes,
      b.external_rating ?? '', b.source, b.created_at,
      b.word_count ?? '', b.list_price ?? '', b.purchase_price ?? '', b.purchase_date || '', b.purchase_channel || '', b.currency || 'CNY',
      b.copy_count || 1, SHELF_STATE_LABEL[b.shelf_state] || b.shelf_state, b.ownership || 'owned', b.age_min ?? '', b.age_max ?? '',
      ...fieldDefs.map((f) => (b.custom_fields || {})[f.name] ?? ''),
    ])];
    sendCsv(res, `family-shelf-books-${todayStr()}.csv`, toCsv(rows));
  });

  api.get('/export/books-template.csv', (req, res) => {
    const header = ['书名', '副标题', '作者', '译者', 'ISBN', '出版社', '出版日期', '页数', '价格', '装帧', '丛书', '语言', '分类', '位置', '标签', '简介', '封面链接', '字数', '实付金额', '购买日期', '购买渠道', '复本数', '书架状态'];
    const sample = ['活着（示例行，导入前可删除）', '', '余华', '', '9787506365437', '作家出版社', '2012-08', '191', 'CNY 20.00', '平装', '余华作品', '中文', '文学', '客厅书架', '经典,中国文学', '示例简介，可留空', '', '120000', '15.8', '2024-05-20', '当当', '1', '在架藏书'];
    sendCsv(res, 'family-shelf-books-template.csv', toCsv([header, sample]));
  });

  api.post('/import/books', async (req, res) => {
    const csv = req.body?.csv;
    if (!csv || typeof csv !== 'string') throw httpError(400, '请提供 CSV 文本');
    const result = importBooksCsv(db, coversDir, csv);
    const { importedIds, ...summary } = result;
    // 对带有封面链接的新书尝试下载封面；失败的保留链接，界面回退到自动生成的封面
    const pending = importedIds.filter((id) => {
      const row = db.prepare('SELECT cover_url, cover_file FROM books WHERE id = ?').get(id);
      return row && row.cover_url && !row.cover_file;
    });
    let cursor = 0;
    async function worker() {
      while (cursor < pending.length) {
        const id = pending[cursor];
        cursor += 1;
        const row = db.prepare('SELECT cover_url FROM books WHERE id = ?').get(id);
        if (!row?.cover_url) continue;
        const file = await downloadCover(row.cover_url, coversDir, 'cover', { fetchImpl, timeoutMs: 9000 });
        if (file) db.prepare('UPDATE books SET cover_file = ?, updated_at = ? WHERE id = ?').run(file, nowISO(), id);
      }
    }
    await Promise.all(Array.from({ length: Math.min(5, pending.length) }, () => worker()));
    res.json({ ok: true, ...summary });
  });

  /* ------------------------- API 404 与错误处理 ------------------------- */

  registerExtendedRoutes(api, { db });
  registerMobileRoutes(api, { db, app, loopbackCheck: options.isLoopbackFn });
  app.use('/api', mobileAccessMiddleware(db, options.isLoopbackFn));
  app.use('/api', api);
  app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }));

  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir, { index: false, maxAge: '1h' }));
    app.get('/mobile', (req, res) => res.redirect('/mobile.html'));
    app.get('*', (req, res) => res.sendFile(path.join(distDir, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    let status = err.status || 500;
    let message = err.message || '服务器内部错误';
    if (err.type === 'entity.too.large') {
      status = 413;
      message = '上传内容过大';
    } else if (err instanceof SyntaxError && err.status === 400) {
      message = '请求内容不是合法的 JSON';
    }
    if (status >= 500) console.error('[api error]', err);
    res.status(status).json({ error: message, code: err.code || undefined });
  });

  return { app, db, dataDir, coversDir };
}

module.exports = { createApp, APP_VERSION };
