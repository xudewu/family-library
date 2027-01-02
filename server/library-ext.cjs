'use strict';

const { addDays, todayStr, daysBetween, parsePriceFromText, parseJSON } = require('./db.cjs');

const SHELF_STATE_LABEL = { shelf: '在架藏书', queue: '待读队列', wishlist: '想读清单', archived: '已归档' };
const OWNERSHIP_LABEL = { owned: '自购收藏', gift: '亲友赠送', borrowed: '借入阅读', digital: '电子/有声' };
const MODE_LABEL = { solo: '自主阅读', together: '亲子共读', audio: '听有声书' };
const PLAN_KIND_LABEL = { queue: '待读排队', plan: '限期读书计划', goal: '周期阅读目标' };
const MILESTONE_CATEGORIES = {
  first: '第一次突破', habit: '习惯养成', independent: '独立阅读', writing: '笔记与表达', award: '收获与认可', custom: '特别时刻',
};

function round(n, digits = 1) {
  const f = 10 ** digits;
  return Math.round((Number(n) || 0) * f) / f;
}

function pct(part, total) {
  if (!total) return 0;
  return round((part / total) * 100, 0);
}

function readerMini(r) {
  if (!r) return null;
  return { id: r.id, name: r.name, relation: r.relation, color: r.color, emoji: r.emoji, birth_year: r.birth_year };
}

function bookSummary(r) {
  if (!r) return null;
  const bid = r.book_id ?? r.id;
  return {
    id: bid,
    title: r.book_title ?? r.title,
    authors: r.book_authors ?? r.authors,
    pages: r.book_pages ?? r.pages,
    word_count: r.word_count ?? null,
    category: r.book_category ?? r.category,
    cover_endpoint: `/api/books/${bid}/cover`,
  };
}

function computeStreaks(datesSet, today) {
  let current = 0;
  let cursor = datesSet.has(today) ? today : addDays(today, -1);
  while (datesSet.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  const sorted = [...datesSet].sort();
  let longest = 0;
  let run = 0;
  let prev = null;
  for (const d of sorted) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = d;
  }
  return { current, longest };
}

/* ----------------------------- 停滞阅读 ----------------------------- */

function computeStalledReadings(db, { readerId = null, asOf = todayStr(), days = 14 } = {}) {
  const params = [];
  let sql = `
    SELECT r.*, b.title AS b_title, b.authors AS b_authors, b.pages AS b_pages, b.category AS b_category,
           b.cover_file AS b_cover, rd.name AS rd_name, rd.color AS rd_color, rd.relation AS rd_relation,
           (SELECT MAX(date) FROM sessions s WHERE s.reading_id = r.id) AS last_read
    FROM readings r JOIN books b ON b.id = r.book_id JOIN readers rd ON rd.id = r.reader_id
    WHERE r.status = 'reading'
  `;
  if (readerId) {
    sql += ' AND r.reader_id = ?';
    params.push(Number(readerId));
  }
  const rows = db.prepare(sql).all(...params);
  const out = [];
  for (const r of rows) {
    const anchor = r.last_read || r.started_at || asOf;
    const idleDays = Math.max(0, daysBetween(anchor, asOf));
    if (idleDays >= days && anchor <= asOf) {
      out.push({
        id: r.id, reading_id: r.id, book_id: r.book_id, progress: r.progress, current_page: r.current_page,
        started_at: r.started_at, last_read: r.last_read || '', days_idle: idleDays, anchor_date: anchor,
        book: { id: r.book_id, title: r.b_title, authors: r.b_authors, pages: r.b_pages, category: r.b_category, cover_endpoint: `/api/books/${r.book_id}/cover` },
        reader: { id: r.reader_id, name: r.rd_name, color: r.rd_color, relation: r.rd_relation },
      });
    }
  }
  return out.sort((a, b) => b.days_idle - a.days_idle);
}

/* ----------------------------- 阅读计划 ----------------------------- */

function planDto(db, row, ctx) {
  const today = ctx.today;
  const book = row.book_id ? ctx.books.get(row.book_id) || null : null;
  const reader = row.reader_id ? ctx.readers.get(row.reader_id) || null : null;
  const params = [];
  let cond = '';
  if (row.book_id) { cond += ' AND r.book_id = ?'; params.push(row.book_id); }
  if (row.reader_id) { cond += ' AND r.reader_id = ?'; params.push(row.reader_id); }
  if (row.start_date) { cond += ' AND s.date >= ?'; params.push(row.start_date); }
  if (row.end_date) { cond += ' AND s.date <= ?'; params.push(row.end_date); }

  const agg = db.prepare(`
    SELECT COUNT(*) AS sessions, COALESCE(SUM(s.minutes),0) AS minutes, COALESCE(SUM(s.pages_read),0) AS pages,
           COUNT(DISTINCT s.date) AS active_days, MAX(s.date) AS last_date
    FROM sessions s JOIN readings r ON r.id = s.reading_id WHERE 1=1${cond}
  `).get(...params);

  let matchingReadings = [];
  if (row.book_id) {
    const rp = [];
    let rq = 'SELECT * FROM readings WHERE book_id = ?';
    rp.push(row.book_id);
    if (row.reader_id) { rq += ' AND reader_id = ?'; rp.push(row.reader_id); }
    rq += " ORDER BY (status = 'reading') DESC, (status = 'finished') DESC, started_at DESC, id DESC";
    matchingReadings = db.prepare(rq).all(...rp);
  }
  const primaryReading = matchingReadings[0] || null;
  const finishedInWindow = matchingReadings.find((r) => r.finished_at
    && (!row.start_date || r.finished_at >= row.start_date)
    && (!row.end_date || r.finished_at <= row.end_date));

  const subGoals = [];
  let progressPercent = 0;
  let targetPages = row.target_pages || null;
  let pagesDone = agg.pages || 0;
  let expectedPercent = null;
  let pace = 'steady';
  let overdueDays = 0;
  let dailyPagesNeeded = 0;
  let achieved = row.status === 'done';

  if (row.kind === 'goal') {
    const finishedCount = row.target_books > 0
      ? db.prepare(`
          SELECT COUNT(*) AS n FROM readings r
          WHERE r.status = 'finished' AND r.finished_at >= ? AND r.finished_at <= ?
          ${row.reader_id ? 'AND r.reader_id = ?' : ''}
        `).get(row.start_date || '0001-01-01', row.end_date || '9999-12-31', ...(row.reader_id ? [row.reader_id] : [])).n
      : 0;
    if (row.target_minutes > 0) subGoals.push({ key: 'minutes', label: '阅读时长', current: agg.minutes, target: row.target_minutes, unit: '分钟', percent: Math.min(100, round((agg.minutes / row.target_minutes) * 100, 0)) });
    if (row.target_books > 0) subGoals.push({ key: 'books', label: '读完本数', current: finishedCount, target: row.target_books, unit: '次', percent: Math.min(100, round((finishedCount / row.target_books) * 100, 0)) });
    if (row.target_days > 0) subGoals.push({ key: 'days', label: '阅读天数', current: agg.active_days, target: row.target_days, unit: '天', percent: Math.min(100, round((agg.active_days / row.target_days) * 100, 0)) });
    progressPercent = subGoals.length ? round(subGoals.reduce((a, g) => a + g.percent, 0) / subGoals.length, 0) : 0;
    achieved = row.status === 'done' || (subGoals.length > 0 && subGoals.every((g) => g.current >= g.target));
  } else if (row.book_id && book) {
    if (row.kind === 'queue') {
      progressPercent = primaryReading && primaryReading.status !== 'abandoned' ? round(primaryReading.progress, 0) : 0;
      pagesDone = primaryReading ? primaryReading.current_page : 0;
      targetPages = book.pages || null;
      achieved = row.status === 'done';
    } else {
      if (!targetPages && book.pages) targetPages = Math.max(1, Math.round(book.pages * (1 - (row.base_progress || 0) / 100)));
      if (finishedInWindow || row.status === 'done') {
        progressPercent = 100;
        achieved = true;
      } else if (targetPages > 0) {
        progressPercent = Math.min(100, round((pagesDone / targetPages) * 100, 0));
        achieved = false;
      } else {
        progressPercent = round(primaryReading ? primaryReading.progress : 0, 0);
        achieved = false;
      }
    }
  } else {
    achieved = row.status === 'done';
  }

  if (row.start_date && row.end_date && row.kind !== 'queue') {
    const totalDays = Math.max(1, daysBetween(row.start_date, row.end_date) + 1);
    if (today >= row.end_date) expectedPercent = 100;
    else if (today >= row.start_date) expectedPercent = round((daysBetween(row.start_date, today) + 1) / totalDays * 100, 0);
    else expectedPercent = 0;
  }

  if (row.status === 'cancelled') pace = 'cancelled';
  else if (row.status === 'done' || achieved) pace = 'done';
  else if (row.status === 'paused') pace = 'paused';
  else if (row.end_date && today > row.end_date) {
    pace = 'overdue';
    overdueDays = Math.max(1, daysBetween(row.end_date, today));
  } else if (row.start_date && today < row.start_date) pace = 'upcoming';
  else if (expectedPercent != null && expectedPercent - progressPercent >= 20) pace = 'behind';
  else pace = row.kind === 'queue' ? 'queue' : 'on_track';

  if (row.kind === 'plan' && targetPages && row.end_date && today <= row.end_date) {
    const remainingPages = Math.max(0, targetPages - pagesDone);
    const daysLeft = Math.max(1, daysBetween(today < row.start_date ? row.start_date : today, row.end_date) + 1);
    dailyPagesNeeded = Math.ceil(remainingPages / daysLeft);
  }

  return {
    ...row,
    book: bookSummary(book || {}),
    reader: readerMini(reader),
    progress_percent: progressPercent,
    pages_done: pagesDone,
    target_pages: targetPages || null,
    minutes_in_plan: agg.minutes || 0,
    sessions_in_plan: agg.sessions || 0,
    active_days_in_plan: agg.active_days || 0,
    last_read: agg.last_date || '',
    expected_percent: expectedPercent,
    pace,
    overdue_days: overdueDays,
    daily_pages_needed: dailyPagesNeeded,
    sub_goals: subGoals,
    achieved: Boolean(achieved),
    reading_id: primaryReading && primaryReading.status === 'reading' ? primaryReading.id : null,
    reading_status: primaryReading ? primaryReading.status : null,
  };
}

function listPlans(db) {
  const today = todayStr();
  const readers = new Map(db.prepare('SELECT * FROM readers').all().map((r) => [r.id, r]));
  const books = new Map(db.prepare('SELECT id, title, authors, pages, word_count, category FROM books').all().map((b) => [b.id, b]));
  const rows = db.prepare('SELECT * FROM reading_plans ORDER BY created_at ASC, id ASC').all();
  const items = rows.map((r) => planDto(db, r, { today, readers, books }));
  const statusRank = { active: 0, paused: 1, done: 2, cancelled: 3 };
  const paceRank = { overdue: 0, behind: 1, upcoming: 2, on_track: 3, queue: 4, steady: 5, done: 6 };
  items.sort((a, b) => {
    const sr = (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9);
    if (sr) return sr;
    if (a.kind === 'queue' && b.kind === 'queue') return (a.priority - b.priority) || a.id - b.id;
    return (paceRank[a.pace] ?? 9) - (paceRank[b.pace] ?? 9) || (a.end_date || '9999').localeCompare(b.end_date || '9999') || a.id - b.id;
  });
  return { items };
}

/* ----------------------------- 藏书盘点 ----------------------------- */

function pubDecadeKey(dateStr) {
  const m = String(dateStr || '').match(/(\d{4})/);
  if (!m) return '未填写';
  const y = Number(m[1]);
  if (y < 1949) return '1949 年前';
  if (y < 1980) return '1950–1979';
  if (y < 2000) return '1980–1999';
  if (y < 2010) return '2000–2009';
  if (y < 2020) return '2010–2019';
  return '2020 至今';
}

function computeCollectionStats(db) {
  const today = todayStr();
  const currentYear = Number(today.slice(0, 4));
  const all = db.prepare('SELECT * FROM books ORDER BY id').all();
  const readingCounts = new Map(db.prepare(`
    SELECT book_id, COUNT(*) AS reading_count, SUM(CASE WHEN status = 'finished' THEN 1 ELSE 0 END) AS finished_count
    FROM readings GROUP BY book_id
  `).all().map((r) => [r.book_id, r]));

  const shelfStateCounts = {};
  for (const k of Object.keys(SHELF_STATE_LABEL)) shelfStateCounts[k] = 0;
  for (const b of all) shelfStateCounts[b.shelf_state || 'shelf'] = (shelfStateCounts[b.shelf_state || 'shelf'] || 0) + 1;

  const owned = all.filter((b) => (b.shelf_state || 'shelf') !== 'wishlist' && (b.shelf_state || 'shelf') !== 'archived');
  const ownedItems = owned.map((b) => {
    const rc = readingCounts.get(b.id) || { reading_count: 0, finished_count: 0 };
    const listPrice = b.list_price != null ? Number(b.list_price) : parsePriceFromText(b.price);
    return { ...b, list_price_num: listPrice, purchase_price_num: b.purchase_price != null ? Number(b.purchase_price) : null, reading_count: rc.reading_count, finished_count: rc.finished_count };
  });

  const ownedCount = ownedItems.length;
  const copiesTotal = ownedItems.reduce((a, b) => a + (b.copy_count || 1), 0);
  const physicalCopies = ownedItems.filter((b) => b.ownership !== 'digital').reduce((a, b) => a + (b.copy_count || 1), 0);
  const wordCountKnown = ownedItems.filter((b) => b.word_count).length;
  const wordCountTotal = ownedItems.reduce((a, b) => a + (b.word_count || 0), 0);

  const spendByCurrency = {};
  const listByCurrency = {};
  for (const b of ownedItems) {
    const cur = b.currency || 'CNY';
    if (b.purchase_price_num != null) spendByCurrency[cur] = round((spendByCurrency[cur] || 0) + b.purchase_price_num, 2);
    if (b.list_price_num != null) listByCurrency[cur] = round((listByCurrency[cur] || 0) + b.list_price_num, 2);
  }
  const cnySpent = spendByCurrency.CNY || 0;
  const cnyList = listByCurrency.CNY || 0;

  const finishedCount = ownedItems.filter((b) => b.finished_count > 0).length;
  const touchedCount = ownedItems.filter((b) => b.reading_count > 0).length;
  const unreadItems = ownedItems.filter((b) => b.reading_count === 0);
  const unreadListValue = round(unreadItems.reduce((a, b) => a + (b.list_price_num || 0), 0), 2);
  const unreadSpentKnown = round(unreadItems.reduce((a, b) => a + (b.purchase_price_num || 0), 0), 2);

  // 月度购书实付（最近 12 个月，仅统计有购买日期的记录；不同币种分开提示）
  const [cy, cm] = today.slice(0, 7).split('-').map(Number);
  const monthlySpend = [];
  for (let i = 11; i >= 0; i -= 1) {
    const dt = new Date(Date.UTC(cy, cm - 1 - i, 1));
    const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    monthlySpend.push({ month: key, label: `${dt.getUTCMonth() + 1}月`, value: 0, count: 0, list: 0 });
  }
  const monthMap = new Map(monthlySpend.map((m) => [m.month, m]));
  let spendMissingDateCount = 0;
  let spendMissingDateAmount = 0;
  for (const b of ownedItems) {
    if (b.purchase_price_num != null && !b.purchase_date) {
      spendMissingDateCount += 1;
      if ((b.currency || 'CNY') === 'CNY') spendMissingDateAmount = round(spendMissingDateAmount + b.purchase_price_num, 2);
    }
    if (!b.purchase_date) continue;
    const m = monthMap.get(b.purchase_date.slice(0, 7));
    if (m) {
      m.count += 1;
      if ((b.currency || 'CNY') === 'CNY') m.value = round(m.value + (b.purchase_price_num || 0), 2);
      m.list = round(m.list + (b.list_price_num || 0), 2);
    }
  }

  // 购买渠道
  const channelMap = new Map();
  for (const b of ownedItems) {
    const name = (b.purchase_channel || '').trim() || '未注明渠道';
    if (!channelMap.has(name)) channelMap.set(name, { name, count: 0, spend: 0, list: 0, unread: 0 });
    const c = channelMap.get(name);
    c.count += 1;
    if ((b.currency || 'CNY') === 'CNY') c.spend = round(c.spend + (b.purchase_price_num || 0), 2);
    c.list = round(c.list + (b.list_price_num || 0), 2);
    if (b.reading_count === 0) c.unread += 1;
  }
  const channels = [...channelMap.values()].map((c) => ({ ...c, share: pct(c.count, ownedCount) })).sort((a, b) => b.spend - a.spend || b.count - a.count);

  // 出版年代
  const decadeOrder = ['1949 年前', '1950–1979', '1980–1999', '2000–2009', '2010–2019', '2020 至今', '未填写'];
  const decadeMap = new Map(decadeOrder.map((k) => [k, { label: k, count: 0, read: 0 }]));
  for (const b of ownedItems) {
    const d = decadeMap.get(pubDecadeKey(b.published_date));
    d.count += 1;
    if (b.reading_count > 0) d.read += 1;
  }
  const decades = decadeOrder.map((k) => decadeMap.get(k)).filter((d) => d.count > 0 || d.label !== '未填写');

  // 分类库存与消化率
  const catMap = new Map();
  for (const b of ownedItems) {
    const k = (b.category || '').trim() || '未分类';
    if (!catMap.has(k)) catMap.set(k, { category: k, total: 0, read: 0, finished: 0, words: 0 });
    const c = catMap.get(k);
    c.total += 1;
    if (b.reading_count > 0) c.read += 1;
    if (b.finished_count > 0) c.finished += 1;
    c.words += b.word_count || 0;
  }
  const categories = [...catMap.values()].map((c) => ({ ...c, unread: c.total - c.read, read_percent: pct(c.read, c.total) })).sort((a, b) => b.total - a.total);

  // v4 多维分类统计：风格 / 适龄分档 / 自定义分类
  const genreMap = new Map();
  const ageBandMap = new Map();
  const ageBandLabel = (b) => {
    if (b.age_min == null && b.age_max == null) return '未标注';
    const lo = b.age_min ?? 0;
    const hi = b.age_max ?? 120;
    if (hi <= 3) return '0–3 岁';
    if (hi <= 6) return '3–6 岁';
    if (hi <= 9) return '6–9 岁';
    if (hi <= 12) return '9–12 岁';
    if (hi <= 15) return '12–15 岁';
    if (hi <= 18) return '15–18 岁';
    if (lo >= 18) return '18 岁以上';
    return '全年龄';
  };
  for (const b of ownedItems) {
    const gk = (b.genre || '').trim() || '未标注';
    if (!genreMap.has(gk)) genreMap.set(gk, { name: gk, count: 0, read: 0 });
    const g = genreMap.get(gk);
    g.count += 1;
    if (b.reading_count > 0) g.read += 1;
    const ak = ageBandLabel(b);
    if (!ageBandMap.has(ak)) ageBandMap.set(ak, { name: ak, count: 0, read: 0 });
    const a = ageBandMap.get(ak);
    a.count += 1;
    if (b.reading_count > 0) a.read += 1;
  }
  const genres = [...genreMap.values()].map((g) => ({ ...g, share: pct(g.count, ownedCount) })).sort((a, b) => b.count - a.count);
  const ageBands = [...ageBandMap.values()].map((a) => ({ ...a, share: pct(a.count, ownedCount) })).sort((a, b) => b.count - a.count);
  const customCatDefs = db.prepare('SELECT * FROM custom_categories ORDER BY sort_order, id').all();
  const linksByBook = new Map();
  for (const l of db.prepare('SELECT book_id, category_id FROM book_categories').all()) {
    if (!linksByBook.has(l.book_id)) linksByBook.set(l.book_id, []);
    linksByBook.get(l.book_id).push(l.category_id);
  }
  const customCategories = customCatDefs.map((c) => {
    const books = ownedItems.filter((b) => (linksByBook.get(b.id) || []).includes(c.id));
    return { id: c.id, name: c.name, color: c.color, count: books.length, read: books.filter((b) => b.reading_count > 0).length, share: pct(books.length, ownedCount) };
  }).filter((c) => c.count > 0).sort((a, b) => b.count - a.count);

  const locMap = new Map();
  for (const b of ownedItems) {
    const k = (b.location || '').trim() || '未设置位置';
    locMap.set(k, (locMap.get(k) || 0) + 1);
  }
  const locations = [...locMap.entries()].map(([name, count]) => ({ name, count, share: pct(count, ownedCount) })).sort((a, b) => b.count - a.count).slice(0, 10);

  // 资料完整度
  const completenessFields = [
    { key: 'isbn', label: 'ISBN 书号', ok: (b) => Boolean(b.isbn) },
    { key: 'publisher', label: '出版社', ok: (b) => Boolean(b.publisher) },
    { key: 'published_date', label: '出版日期', ok: (b) => Boolean(b.published_date) },
    { key: 'pages', label: '页数', ok: (b) => Boolean(b.pages) },
    { key: 'word_count', label: '字数', ok: (b) => Boolean(b.word_count) },
    { key: 'cover', label: '封面已本地化', ok: (b) => Boolean(b.cover_file) },
    { key: 'purchase_price', label: '实付金额', ok: (b) => b.purchase_price_num != null },
    { key: 'purchase_date', label: '购买日期', ok: (b) => Boolean(b.purchase_date) },
    { key: 'purchase_channel', label: '购买渠道', ok: (b) => Boolean(b.purchase_channel) },
  ];
  const completeness = completenessFields.map((f) => {
    const filled = ownedItems.filter(f.ok).length;
    return { key: f.key, label: f.label, filled, total: ownedCount, percent: pct(filled, ownedCount) };
  });

  // 适龄匹配
  const taggedAgeBooks = ownedItems.filter((b) => b.age_min != null || b.age_max != null).length;
  const readers = db.prepare('SELECT * FROM readers ORDER BY id').all();
  const ageFit = readers.map((r) => {
    const age = r.birth_year ? currentYear - r.birth_year : null;
    if (age == null) return { id: r.id, name: r.name, color: r.color, emoji: r.emoji, age: null, fitCount: 0, taggedTotal: taggedAgeBooks };
    const fitCount = ownedItems.filter((b) => (b.age_min == null || age >= b.age_min) && (b.age_max == null || age <= b.age_max)).length;
    return { id: r.id, name: r.name, color: r.color, emoji: r.emoji, age, fitCount, taggedTotal: taggedAgeBooks };
  });

  const oldestUnread = [...unreadItems]
    .sort((a, b) => String(a.purchase_date || '9999-99-99').localeCompare(String(b.purchase_date || '9999-99-99')) || a.created_at.localeCompare(b.created_at))
    .slice(0, 8)
    .map((b) => ({
      id: b.id, title: b.title, authors: b.authors, category: b.category, pages: b.pages, word_count: b.word_count,
      purchase_date: b.purchase_date, purchase_channel: b.purchase_channel, list_price: b.list_price_num, purchase_price: b.purchase_price_num,
      location: b.location, cover_endpoint: `/api/books/${b.id}/cover`,
    }));

  return {
    generatedAt: new Date().toISOString(),
    shelfStateCounts,
    summary: {
      ownedCount, copiesTotal, physicalCopies, wishlistCount: shelfStateCounts.wishlist || 0, archivedCount: shelfStateCounts.archived || 0,
      wordCountTotal, wordCountKnown, spendByCurrency, listByCurrency, cnySpent, cnyList,
      discount: cnySpent > 0 && cnyList > 0 ? round((cnySpent / cnyList) * 10, 1) : null,
      finishedCount, touchedCount, readRate: pct(touchedCount, ownedCount), unreadCount: unreadItems.length,
      unreadListValue, unreadSpentKnown,
      spendMissingDateCount, spendMissingDateAmount,
    },
    monthlySpend,
    channels,
    decades,
    categories,
    genres,
    ageBands,
    customCategories,
    locations,
    completeness,
    ageFit,
    oldestUnread,
  };
}

/* ----------------------------- 阅读历程与里程碑 ----------------------------- */

function computeJourney(db, readerId = null) {
  const today = todayStr();
  const currentYear = Number(today.slice(0, 4));
  const readers = db.prepare('SELECT * FROM readers ORDER BY id').all();
  const selectedReader = readerId ? readers.find((r) => r.id === Number(readerId)) : null;
  if (readerId && !selectedReader) {
    const err = new Error('读者不存在');
    err.status = 404;
    throw err;
  }

  const readerRows = readerId ? readers.filter((r) => r.id === Number(readerId)) : readers;
  const rp = readerRows.map((r) => r.id);
  const filterR = rp.length ? ` AND r.reader_id IN (${rp.map(() => '?').join(',')})` : ' AND 1=0';
  const allReadersClause = readerId ? filterR : '';

  const sessions = db.prepare(`
    SELECT s.*, r.reader_id, r.book_id, r.started_at, r.status AS reading_status,
           b.pages AS book_pages, b.word_count, b.title AS book_title, b.authors AS book_authors, b.category AS book_category
    FROM sessions s JOIN readings r ON r.id = s.reading_id JOIN books b ON b.id = r.book_id
    WHERE 1=1${allReadersClause} ORDER BY s.date ASC, s.id ASC
  `).all(...(readerId ? rp : []));

  const readings = readerId
    ? db.prepare('SELECT * FROM readings WHERE reader_id = ? ORDER BY started_at ASC, id ASC').all(Number(readerId))
    : db.prepare('SELECT * FROM readings ORDER BY started_at ASC, id ASC').all();

  const booksRows = db.prepare('SELECT * FROM books').all();
  const bookMap = new Map(booksRows.map((b) => [b.id, b]));
  const readerMap = new Map(readers.map((r) => [r.id, r]));

  const dateSet = new Set();
  let totalMinutes = 0;
  let totalPages = 0;
  let estimatedWords = 0;
  let notesCount = 0;
  const modeMinutes = { solo: 0, together: 0, audio: 0 };
  const categories = new Set();
  const yearMap = new Map();
  let companionMinutes = 0;

  const ensureYear = (year) => {
    if (!yearMap.has(year)) {
      yearMap.set(year, {
        year, age: selectedReader?.birth_year ? year - selectedReader.birth_year : null,
        minutes: 0, pages: 0, est_words: 0, sessions: 0, finished: 0, notes: 0,
        solo_minutes: 0, together_minutes: 0, audio_minutes: 0,
        activeDates: new Set(), categories: new Set(), rated: [], finishedBooks: [], seenBooks: new Set(),
      });
    }
    return yearMap.get(year);
  };

  for (const s of sessions) {
    const mins = s.minutes || 0;
    const pages = s.pages_read || 0;
    const ew = s.book_pages && s.word_count ? Math.round((pages / s.book_pages) * s.word_count) : 0;
    totalMinutes += mins;
    totalPages += pages;
    estimatedWords += ew;
    if ((s.note && s.note.trim()) || (s.quote && s.quote.trim())) notesCount += 1;
    dateSet.add(s.date);
    const mode = modeMinutes[s.mode] != null ? s.mode : 'solo';
    modeMinutes[mode] += mins;
    if (s.partner_reader_id === Number(readerId) && readerId) companionMinutes += mins;
    if (s.book_category) categories.add(s.book_category);

    const y = Number(s.date.slice(0, 4));
    if (y >= 1900 && y <= currentYear + 1) {
      const yb = ensureYear(y);
      yb.minutes += mins;
      yb.pages += pages;
      yb.est_words += ew;
      yb.sessions += 1;
      yb[`${mode}_minutes`] += mins;
      yb.activeDates.add(s.date);
      if (s.book_category) yb.categories.add(s.book_category);
      if (s.note || s.quote) yb.notes += 1;
    }
  }

  const finishedRows = readings.filter((r) => r.status === 'finished' && r.finished_at).sort((a, b) => a.finished_at.localeCompare(b.finished_at) || a.id - b.id);
  const finishedBooksSeen = new Map();
  for (const r of finishedRows) {
    const b = bookMap.get(r.book_id);
    if (!b) continue;
    if (!finishedBooksSeen.has(b.id)) finishedBooksSeen.set(b.id, { ...b, first_finished: r.finished_at });
    const y = Number(r.finished_at.slice(0, 4));
    const yb = ensureYear(y);
    yb.finished += 1;
    if (r.rating) yb.rated.push(r.rating);
    if (!yb.seenBooks.has(b.id)) {
      yb.seenBooks.add(b.id);
      yb.finishedBooks.push({
        book_id: b.id, title: b.title, authors: b.authors, pages: b.pages, word_count: b.word_count,
        cover_endpoint: `/api/books/${b.id}/cover`, finished_at: r.finished_at, rating: r.rating,
      });
    }
  }

  // 补充只有开始记录没有场次的年份
  for (const r of readings) {
    const y = Number(String(r.started_at || '').slice(0, 4));
    if (y >= 1900 && y <= currentYear + 1) ensureYear(y);
  }

  const allDatesSorted = [...dateSet].sort();
  const firstDateCandidates = [...allDatesSorted, ...readings.map((r) => r.started_at).filter(Boolean)].sort();
  const firstDate = firstDateCandidates[0] || '';
  const lastDate = allDatesSorted[allDatesSorted.length - 1] || (firstDateCandidates.length ? firstDateCandidates[firstDateCandidates.length - 1] : '');
  const streaks = computeStreaks(dateSet, today);

  // 重读书目统计
  const byBook = new Map();
  for (const r of readings) {
    if (!byBook.has(r.book_id)) byBook.set(r.book_id, { reading_ids: [], finished: 0, last_read: '', ratings: [] });
    const x = byBook.get(r.book_id);
    x.reading_ids.push(r.id);
    if (r.status === 'finished') x.finished += 1;
    if (r.rating) x.ratings.push(r.rating);
  }
  const aggByBook = new Map(db.prepare(`
    SELECT r.book_id, COALESCE(SUM(s.minutes),0) AS minutes, MAX(s.date) AS last_read, COUNT(s.id) AS sessions
    FROM sessions s JOIN readings r ON r.id = s.reading_id
    ${readerId ? 'WHERE r.reader_id = ?' : ''} GROUP BY r.book_id
  `).all(...(readerId ? [Number(readerId)] : [])).map((x) => [x.book_id, x]));

  const allTouched = [];
  for (const [bid, x] of byBook) {
    const b = bookMap.get(bid);
    if (!b) continue;
    const agg = aggByBook.get(bid) || { minutes: 0, last_read: '', sessions: 0 };
    const ratings = x.ratings;
    allTouched.push({
      book_id: bid, title: b.title, authors: b.authors, category: b.category, pages: b.pages, word_count: b.word_count,
      cover_endpoint: `/api/books/${bid}/cover`, reading_count: x.reading_ids.length, finished_count: x.finished,
      minutes: agg.minutes, last_read: agg.last_read || '',
      avg_rating: ratings.length ? round(ratings.reduce((a, v) => a + v, 0) / ratings.length, 1) : null,
    });
  }
  const rereadBooks = allTouched.filter((x) => x.reading_count >= 2).sort((a, b) => b.reading_count - a.reading_count || b.minutes - a.minutes);
  const topRereads = [...allTouched].sort((a, b) => b.reading_count - a.reading_count || b.minutes - a.minutes).slice(0, 10);

  // 读后感亮点
  const reviewRows = db.prepare(`
    SELECT r.id AS reading_id, r.book_id, r.review, r.rating, COALESCE(r.finished_at, substr(r.updated_at,1,10)) AS date, r.reader_id
    FROM readings r WHERE trim(r.review) <> '' ${readerId ? 'AND r.reader_id = ?' : ''}
    ORDER BY COALESCE(r.rating,0) DESC, date DESC LIMIT 12
  `).all(...(readerId ? [Number(readerId)] : [])).map((r) => {
    const b = bookMap.get(r.book_id);
    return { ...r, title: b?.title || '', authors: b?.authors || '', reader: readerMini(readerMap.get(r.reader_id)) };
  });

  const yearly = [...yearMap.values()].filter((y) => y.sessions > 0 || y.finished > 0 || y.year === currentYear).sort((a, b) => a.year - b.year).map((y) => ({
    ...y,
    activeDays: y.activeDates.size,
    active_dates: undefined,
    categories: y.categories.size,
    topCategories: [...y.categories].slice(0, 4),
    avg_rating: y.rated.length ? round(y.rated.reduce((a, v) => a + v, 0) / y.rated.length, 1) : null,
    rated: undefined,
    seenBooks: undefined,
    modeShares: {
      solo: pct(y.solo_minutes, y.minutes),
      together: pct(y.together_minutes, y.minutes),
      audio: pct(y.audio_minutes, y.minutes),
    },
  }));

  // 自动里程碑
  const auto = [];
  const bookByReading = new Map(readings.map((r) => [r.id, r.book_id]));
  if (allDatesSorted.length) {
    const firstD = allDatesSorted[0];
    auto.push({ uid: 'auto-first-read', source: 'auto', date: firstD, title: '第一次留下阅读足迹', category: 'first', icon: 'sprout', text: `从这一天开始，阅读被认真地记录了下来。`, reader_id: readerId || null });
  }
  if (finishedRows.length) {
    const f0 = finishedRows[0];
    const b0 = bookMap.get(f0.book_id);
    auto.push({ uid: 'auto-first-finish', source: 'auto', date: f0.finished_at, title: `第一次读完《${b0?.title || '一本书'}》`, category: 'first', icon: 'flag', text: f0.rating ? `读完时给自己打了 ${f0.rating} 星。` : '第一次把一本书从头到尾读完。', book_id: f0.book_id, reader_id: f0.reader_id });
  }
  const firstNote = sessions.find((s) => (s.note && s.note.trim()) || (s.quote && s.quote.trim()));
  if (firstNote) {
    auto.push({ uid: 'auto-first-note', source: 'auto', date: firstNote.date, title: '第一次写下阅读感想或摘抄', category: 'note', icon: 'pen', text: firstNote.quote ? `“${firstNote.quote.slice(0, 60)}”` : firstNote.note.slice(0, 70), book_id: firstNote.book_id, reader_id: firstNote.reader_id });
  }

  // 累计读完不同书目里程碑
  const firstFinishedByBook = new Map();
  for (const f of finishedRows) if (!firstFinishedByBook.has(f.book_id)) firstFinishedByBook.set(f.book_id, f.finished_at);
  const distinctFinishDates = [...firstFinishedByBook.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  for (const n of [5, 10, 25, 50, 100, 200]) {
    if (distinctFinishDates.length >= n) {
      const hit = distinctFinishDates[n - 1];
      const b = bookMap.get(hit[0]);
      auto.push({ uid: `auto-books-${n}`, source: 'auto', date: hit[1], title: `累计读完 ${n} 本不同的书`, category: 'volume', icon: 'award', text: `第 ${n} 本是《${b?.title || ''}》。从读完这一本开始，一座属于自己的精神书架慢慢成形。`, book_id: hit[0], reader_id: readerId || null });
    }
  }

  // 连续阅读天数里程碑
  for (const n of [7, 21, 30, 100]) {
    let run = 0;
    let prev = null;
    let hitDate = null;
    for (const d of allDatesSorted) {
      run = prev && addDays(prev, 1) === d ? run + 1 : 1;
      if (run >= n) { hitDate = d; break; }
      prev = d;
    }
    if (hitDate) {
      auto.push({ uid: `auto-streak-${n}`, source: 'auto', date: hitDate, title: `第一次连续阅读满 ${n} 天`, category: 'habit', icon: 'flame', text: `坚持不是口号，是每一天翻开书的小动作。第 ${n} 天在 ${hitDate} 达成。`, reader_id: readerId || null });
    }
  }

  // 时长与字数里程碑（按有记录的日期顺序累计）
  const byDateAgg = new Map();
  for (const s of sessions) {
    const x = byDateAgg.get(s.date) || { minutes: 0, words: 0 };
    x.minutes += s.minutes || 0;
    if (s.book_pages && s.word_count) x.words += Math.round(((s.pages_read || 0) / s.book_pages) * s.word_count);
    byDateAgg.set(s.date, x);
  }
  let cumMin = 0;
  let cumWords = 0;
  const minMarks = [{ m: 600, label: '10 小时' }, { m: 3600, label: '60 小时' }, { m: 18000, label: '300 小时' }];
  const wordMarks = [{ w: 100000, label: '10 万字' }, { w: 500000, label: '50 万字' }, { w: 1000000, label: '100 万字' }, { w: 5000000, label: '500 万字' }];
  for (const d of [...byDateAgg.keys()].sort()) {
    cumMin += byDateAgg.get(d).minutes;
    cumWords += byDateAgg.get(d).words;
    for (const mark of minMarks) {
      if (!mark.hit && cumMin >= mark.m) {
        mark.hit = true;
        auto.push({ uid: `auto-min-${mark.m}`, source: 'auto', date: d, title: `累计阅读时长超过 ${mark.label}`, category: 'volume', icon: 'clock', text: `一点一滴积累起来的时光，从不辜负人。`, reader_id: readerId || null });
      }
    }
    for (const mark of wordMarks) {
      if (!mark.hit && cumWords >= mark.w) {
        mark.hit = true;
        auto.push({ uid: `auto-word-${mark.w}`, source: 'auto', date: d, title: `累计阅读估算字数突破 ${mark.label}`, category: 'volume', icon: 'book', text: '按每本书的字数与阅读页数折算（未填字数的书不计入），阅读量又上了一个台阶。', reader_id: readerId || null });
      }
    }
  }

  // 分类广度
  const seenCats = new Set();
  for (const s of sessions) {
    if (s.book_category) seenCats.add(s.book_category);
    if (seenCats.size === 5) {
      auto.push({ uid: 'auto-cats-5', source: 'auto', date: s.date, title: '阅读版图拓展到 5 个类别', category: 'habit', icon: 'compass', text: `涉猎越来越广：${[...seenCats].slice(0, 5).join('、')}。`, reader_id: readerId || null });
      break;
    }
  }

  // 三读同一本书（用按 book_id 分组的 reading_ids，避免嵌套全表扫描）
  const readingById = new Map(readings.map((r) => [r.id, r]));
  for (const rb of rereadBooks) {
    const ids = byBook.get(rb.book_id)?.reading_ids || [];
    const rlist = ids.map((id) => readingById.get(id)).filter(Boolean).sort((a, b) => a.started_at.localeCompare(b.started_at) || a.id - b.id);
    if (rlist.length >= 3) {
      const third = rlist[2];
      auto.push({ uid: `auto-thrice-${rb.book_id}`, source: 'auto', date: third.started_at, title: `第三次翻开《${rb.title}》`, category: 'repeat', icon: 'repeat', text: '真正喜欢的书，值得在成长的不同时期一遍遍重逢。', book_id: rb.book_id, reader_id: third.reader_id });
      break;
    }
  }

  // 家长手记里程碑
  const mParams = readerId ? [Number(readerId)] : [];
  const manualRows = db.prepare(`
    SELECT m.*, b.title AS m_book_title FROM milestones m LEFT JOIN books b ON b.id = m.book_id
    WHERE 1=1 ${readerId ? 'AND m.reader_id = ?' : ''} ORDER BY m.date DESC, m.id DESC
  `).all(...mParams).map((m) => ({
    ...m, source: 'manual', milestone_id: m.id, text: m.note, icon: 'heart', book_title: m.m_book_title || (m.book_id ? bookMap.get(m.book_id)?.title : ''),
    reader: readerMini(readerMap.get(m.reader_id)),
  }));

  const timeline = [...manualRows, ...auto.map((m) => ({ ...m, reader: readerMini(readerMap.get(m.reader_id)) }))]
    .sort((a, b) => b.date.localeCompare(a.date) || (a.source === b.source ? 0 : a.source === 'manual' ? -1 : 1));

  // 各年份内首次出现的类别用于更准确的 topCategories
  for (const yb of yearly) {
    const cats = new Map();
    for (const s of sessions) {
      if (Number(s.date.slice(0, 4)) === yb.year && s.book_category) cats.set(s.book_category, (cats.get(s.book_category) || 0) + (s.minutes || 0));
    }
    yb.topCategories = [...cats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
  }

  const finishedSpans = finishedRows
    .map((r) => daysBetween(r.started_at, r.finished_at) + 1)
    .filter((n) => n > 0 && n < 2000);
  const ratedAll = readings.filter((r) => r.rating).map((r) => r.rating);
  const longestBook = [...finishedRows].map((r) => bookMap.get(r.book_id)).filter(Boolean).sort((a, b) => (b.pages || 0) - (a.pages || 0))[0] || null;

  // 陪伴家人共读时长（作为搭档被计入的场次）
  const partnerComp = readerId ? db.prepare(`
    SELECT COALESCE(SUM(s.minutes),0) AS m FROM sessions s WHERE s.partner_reader_id = ?
  `).get(Number(readerId)).m : modeMinutes.together;

  return {
    reader: selectedReader ? readerMini(selectedReader) : null,
    summary: {
      first_date: firstDate, last_date: lastDate,
      days: firstDate ? daysBetween(firstDate, lastDate < firstDate ? firstDate : lastDate) + 1 : 0,
      finished_count: finishedRows.length,
      distinct_finished_books: finishedBooksSeen.size,
      distinct_touched_books: allTouched.length,
      reread_book_count: rereadBooks.length,
      total_minutes: totalMinutes,
      total_pages: totalPages,
      estimated_words: estimatedWords,
      sessions_count: sessions.length,
      active_days: dateSet.size,
      current_streak: streaks.current,
      longest_streak: streaks.longest,
      notes_count: notesCount,
      reviews_count: db.prepare(`SELECT COUNT(*) AS n FROM readings r WHERE trim(r.review) <> '' ${readerId ? 'AND r.reader_id = ?' : ''}`).get(...(readerId ? [Number(readerId)] : [])).n,
      categories_count: categories.size,
      avg_rating: ratedAll.length ? round(ratedAll.reduce((a, v) => a + v, 0) / ratedAll.length, 1) : null,
      avg_finish_days: finishedSpans.length ? round(finishedSpans.reduce((a, v) => a + v, 0) / finishedSpans.length, 1) : null,
      longest_book: longestBook ? { book_id: longestBook.id, title: longestBook.title, pages: longestBook.pages } : null,
      companion_minutes: partnerComp,
      mode_minutes: modeMinutes,
      mode_shares: { solo: pct(modeMinutes.solo, totalMinutes), together: pct(modeMinutes.together, totalMinutes), audio: pct(modeMinutes.audio, totalMinutes) },
    },
    yearly,
    timeline,
    rereadBooks: rereadBooks.slice(0, 12),
    topRereads,
    reviews: reviewRows,
  };
}

module.exports = {
  SHELF_STATE_LABEL, OWNERSHIP_LABEL, MODE_LABEL, PLAN_KIND_LABEL, MILESTONE_CATEGORIES,
  computeStalledReadings, listPlans, computeCollectionStats, computeJourney,
};
