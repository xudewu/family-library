'use strict';

const { addDays, todayStr } = require('./db.cjs');
const { computeStalledReadings, MODE_LABEL } = require('./library-ext.cjs');

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const TIME_BUCKETS = [
  { key: 'early', label: '早晨', range: '5–9 点', from: 5, to: 9 },
  { key: 'forenoon', label: '上午', range: '9–12 点', from: 9, to: 12 },
  { key: 'afternoon', label: '下午', range: '12–18 点', from: 12, to: 18 },
  { key: 'evening', label: '晚上', range: '18–22 点', from: 18, to: 22 },
  { key: 'night', label: '深夜', range: '22–5 点', from: 22, to: 29 },
];

function pad(n) {
  return String(n).padStart(2, '0');
}

function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function dayOfWeek(dateStr) {
  // 0 = Monday ... 6 = Sunday
  return (parseDate(dateStr).getUTCDay() + 6) % 7;
}

function daysBetween(from, to) {
  return Math.round((parseDate(to) - parseDate(from)) / 86400000) + 1;
}

function round(n, digits = 1) {
  const f = 10 ** digits;
  return Math.round((Number(n) || 0) * f) / f;
}

function pct(part, total) {
  if (!total) return 0;
  return round((part / total) * 100, 0);
}

function timeBucket(startTime) {
  if (!startTime) return null;
  const m = String(startTime).match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  for (const b of TIME_BUCKETS) {
    if (h >= b.from && h < b.to) return b.key;
  }
  return 'night';
}

function computeStreaks(datesSet, today) {
  // current streak: ending today or yesterday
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
    if (prev && addDays(prev, 1) === d) run += 1;
    else run = 1;
    if (run > longest) longest = run;
    prev = d;
  }
  return { current, longest };
}

/**
 * @param {DatabaseSync} db
 * @param {{readerId?: number|null, from: string, to: string}} opts
 */
function computeAnalytics(db, { readerId = null, from, to }) {
  const today = todayStr();
  const days = daysBetween(from, to);
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(days - 1));
  const readerFilter = readerId ? ' AND r.reader_id = ?' : '';
  const readerParams = readerId ? [Number(readerId)] : [];

  const readers = db.prepare('SELECT id, name, relation, color, emoji, yearly_goal FROM readers ORDER BY id').all();
  const selectedReader = readerId ? readers.find((r) => r.id === Number(readerId)) || null : null;
  if (readerId && !selectedReader) {
    const err = new Error('读者不存在');
    err.status = 404;
    throw err;
  }

  const sessionRows = db.prepare(`
    SELECT s.id, s.reading_id, s.date, s.start_time, s.minutes, s.pages_read, s.note, s.quote, s.mode, s.partner_reader_id,
           r.reader_id, r.book_id, b.title, b.authors, b.category, b.pages AS book_pages, b.word_count, b.cover_file, b.isbn,
           rd.name AS reader_name, rd.color AS reader_color, rd.emoji AS reader_emoji
    FROM sessions s
    JOIN readings r ON r.id = s.reading_id
    JOIN books b ON b.id = r.book_id
    JOIN readers rd ON rd.id = r.reader_id
    WHERE s.date BETWEEN ? AND ?${readerFilter}
    ORDER BY s.date ASC, s.id ASC
  `).all(from, to, ...readerParams);

  const prevAgg = db.prepare(`
    SELECT COALESCE(SUM(s.minutes), 0) AS minutes, COUNT(s.id) AS sessions, COALESCE(SUM(s.pages_read), 0) AS pages
    FROM sessions s JOIN readings r ON r.id = s.reading_id
    WHERE s.date BETWEEN ? AND ?${readerFilter}
  `).get(prevFrom, prevTo, ...readerParams);

  // Finished in range
  const finishedRows = db.prepare(`
    SELECT r.id, r.book_id, r.reader_id, r.finished_at, r.rating, r.review, b.title, b.authors, b.category, b.cover_file, b.pages AS book_pages, b.word_count,
           rd.name AS reader_name, rd.color AS reader_color
    FROM readings r JOIN books b ON b.id = r.book_id JOIN readers rd ON rd.id = r.reader_id
    WHERE r.status = 'finished' AND r.finished_at BETWEEN ? AND ?${readerFilter}
    ORDER BY r.finished_at ASC
  `).all(from, to, ...readerParams);

  const startedCount = db.prepare(`
    SELECT COUNT(*) AS n FROM readings r WHERE r.started_at BETWEEN ? AND ?${readerFilter}
  `).get(from, to, ...readerParams).n;

  // All dates for streaks (not just range)
  const allDatesRows = db.prepare(`
    SELECT DISTINCT s.date FROM sessions s JOIN readings r ON r.id = s.reading_id
    WHERE s.date <= ?${readerFilter}
  `).all(today, ...readerParams);
  const allDates = new Set(allDatesRows.map((x) => x.date));
  const streaks = computeStreaks(allDates, today);

  const totalMinutes = sessionRows.reduce((a, s) => a + (s.minutes || 0), 0);
  const totalPages = sessionRows.reduce((a, s) => a + (s.pages_read || 0), 0);
  const estimatedWords = sessionRows.reduce((a, s) => a + (s.book_pages > 0 && s.word_count > 0 ? (s.pages_read || 0) * s.word_count / s.book_pages : 0), 0);
  const finishedWords = finishedRows.reduce((a, f) => a + (f.word_count || 0), 0);
  const finishedWordsKnown = finishedRows.filter((f) => f.word_count > 0).length;
  const pageSessionMinutes = sessionRows.reduce((a, s) => a + (s.pages_read > 0 ? (s.minutes || 0) : 0), 0);
  const pageSessionPages = sessionRows.reduce((a, s) => a + (s.pages_read || 0), 0);
  const totalSessions = sessionRows.length;
  const notesCount = sessionRows.filter((s) => (s.note && s.note.trim()) || (s.quote && s.quote.trim())).length;

  const modeMap = { solo: { key: 'solo', label: MODE_LABEL.solo, minutes: 0, sessions: 0 }, together: { key: 'together', label: MODE_LABEL.together, minutes: 0, sessions: 0 }, audio: { key: 'audio', label: MODE_LABEL.audio, minutes: 0, sessions: 0 } };
  for (const s of sessionRows) {
    const k = modeMap[s.mode] ? s.mode : 'solo';
    modeMap[k].minutes += s.minutes || 0;
    modeMap[k].sessions += 1;
  }
  const modeBreakdown = Object.values(modeMap).map((m) => ({ ...m, share: pct(m.minutes, totalMinutes) }));
  const companionMinutes = Math.round(modeMap.together.minutes);
  const partnerAccompanyMinutes = selectedReader
    ? db.prepare('SELECT COALESCE(SUM(s.minutes),0) AS m FROM sessions s WHERE s.partner_reader_id = ? AND s.date BETWEEN ? AND ?').get(selectedReader.id, from, to).m
    : Math.round(modeMap.together.minutes);

  // Daily
  const dayMap = new Map();
  for (let i = 0; i < days; i += 1) {
    const d = addDays(from, i);
    dayMap.set(d, { date: d, minutes: 0, pages: 0, est_words: 0, sessions: 0 });
  }
  for (const s of sessionRows) {
    const d = dayMap.get(s.date);
    if (!d) continue;
    d.minutes += s.minutes || 0;
    d.pages += s.pages_read || 0;
    d.est_words += s.book_pages > 0 && s.word_count > 0 ? Math.round((s.pages_read || 0) * s.word_count / s.book_pages) : 0;
    d.sessions += 1;
  }
  const daily = [...dayMap.values()];
  const activeDays = daily.filter((d) => d.sessions > 0).length;

  // 阅读日历：截至 to 的最近 140 天，不随所选范围缩短，保证日历始终有足够的观察窗口
  const heatFrom = addDays(to, -139);
  const heatRows = db.prepare(`
    SELECT s.date, COALESCE(SUM(s.minutes), 0) AS minutes, COUNT(*) AS sessions
    FROM sessions s JOIN readings r ON r.id = s.reading_id
    WHERE s.date BETWEEN ? AND ?${readerFilter} GROUP BY s.date
  `).all(heatFrom, to, ...readerParams);
  const heatMap = new Map(heatRows.map((r) => [r.date, r]));
  const heatmap = [];
  for (let i = 0; i < 140; i += 1) {
    const date = addDays(heatFrom, i);
    const h = heatMap.get(date);
    heatmap.push({ date, minutes: h ? h.minutes : 0, sessions: h ? h.sessions : 0 });
  }

  // Weekly buckets (Monday-start), include only buckets intersecting range
  const weekMap = new Map();
  for (const d of daily) {
    const dt = parseDate(d.date);
    const offset = (dt.getUTCDay() + 6) % 7;
    const monday = addDays(d.date, -offset);
    if (!weekMap.has(monday)) weekMap.set(monday, { week_start: monday, label: `${Number(monday.slice(5, 7))}/${Number(monday.slice(8, 10))}`, minutes: 0, pages: 0, est_words: 0, sessions: 0, finished: 0 });
    const w = weekMap.get(monday);
    w.minutes += d.minutes;
    w.pages += d.pages;
    w.est_words += d.est_words;
    w.sessions += d.sessions;
  }
  for (const f of finishedRows) {
    const offset = (parseDate(f.finished_at).getUTCDay() + 6) % 7;
    const monday = addDays(f.finished_at, -offset);
    const w = weekMap.get(monday);
    if (w) w.finished += 1;
  }
  const weekly = [...weekMap.values()];

  // Monthly
  const monthMap = new Map();
  for (const d of daily) {
    const key = d.date.slice(0, 7);
    if (!monthMap.has(key)) monthMap.set(key, { month: key, label: `${Number(key.slice(5, 7))}月`, minutes: 0, pages: 0, est_words: 0, sessions: 0, finished: 0 });
    const m = monthMap.get(key);
    m.minutes += d.minutes;
    m.pages += d.pages;
    m.est_words += d.est_words;
    m.sessions += d.sessions;
  }
  for (const f of finishedRows) {
    const key = f.finished_at.slice(0, 7);
    if (monthMap.has(key)) monthMap.get(key).finished += 1;
  }
  const monthly = [...monthMap.values()];

  // Weekday distribution (average per occurrence of that weekday in range)
  const weekdayCounts = Array(7).fill(0);
  for (const d of daily) weekdayCounts[dayOfWeek(d.date)] += 1;
  const weekday = WEEKDAYS.map((label, i) => {
    const mins = daily.filter((d) => dayOfWeek(d.date) === i).reduce((a, d) => a + d.minutes, 0);
    const sess = daily.filter((d) => dayOfWeek(d.date) === i).reduce((a, d) => a + d.sessions, 0);
    return {
      index: i,
      label,
      minutes: mins,
      sessions: sess,
      avg_minutes: weekdayCounts[i] ? round(mins / weekdayCounts[i], 1) : 0,
      occurrences: weekdayCounts[i],
    };
  });
  const weekdayAvg = round(weekday.reduce((a, d) => a + d.avg_minutes, 0) / 7, 1);

  // Time of day
  const timeMap = new Map(TIME_BUCKETS.map((b) => [b.key, { key: b.key, label: b.label, range: b.range, minutes: 0, sessions: 0 }]));
  let unknownTimeMinutes = 0;
  for (const s of sessionRows) {
    const key = timeBucket(s.start_time);
    if (!key) {
      unknownTimeMinutes += s.minutes || 0;
      continue;
    }
    const b = timeMap.get(key);
    if (b) {
      b.minutes += s.minutes || 0;
      b.sessions += 1;
    }
  }
  const timeOfDay = [...timeMap.values()];
  const knownTimeMinutes = timeOfDay.reduce((a, b) => a + b.minutes, 0);
  for (const b of timeOfDay) b.share = pct(b.minutes, knownTimeMinutes);
  timeOfDay.push({ key: 'unknown', label: '未记录时段', range: '—', minutes: unknownTimeMinutes, sessions: 0, share: pct(unknownTimeMinutes, totalMinutes), muted: true });

  // Categories
  const catMap = new Map();
  for (const s of sessionRows) {
    const key = (s.category || '').trim() || '未分类';
    if (!catMap.has(key)) catMap.set(key, { category: key, minutes: 0, sessions: 0, books: new Set() });
    const c = catMap.get(key);
    c.minutes += s.minutes || 0;
    c.sessions += 1;
    c.books.add(s.book_id);
  }
  const categories = [...catMap.values()]
    .map((c) => ({ category: c.category, minutes: c.minutes, sessions: c.sessions, books: c.books.size, share: pct(c.minutes, totalMinutes) }))
    .sort((a, b) => b.minutes - a.minutes || b.sessions - a.sessions);

  // Books: readingCount = readings started in range OR having sessions in range
  const readingsInRange = db.prepare(`
    SELECT r.id, r.book_id, r.reader_id, r.status, r.started_at, r.finished_at, r.current_page, r.progress, r.rating,
           b.title, b.authors, b.category, b.publisher, b.cover_file, b.pages AS book_pages, b.isbn,
           rd.name AS reader_name, rd.color AS reader_color, rd.emoji AS reader_emoji
    FROM readings r JOIN books b ON b.id = r.book_id JOIN readers rd ON rd.id = r.reader_id
    WHERE (r.started_at BETWEEN ? AND ?)${readerFilter}
  `).all(from, to, ...readerParams);
  const sessionReadingIds = new Set(sessionRows.map((s) => s.reading_id));
  const allReadings = db.prepare(`
    SELECT r.id, r.book_id, r.reader_id, r.status, r.started_at, r.finished_at, r.current_page, r.progress, r.rating,
           b.title, b.authors, b.category, b.publisher, b.cover_file, b.pages AS book_pages, b.isbn,
           rd.name AS reader_name, rd.color AS reader_color, rd.emoji AS reader_emoji
    FROM readings r JOIN books b ON b.id = r.book_id JOIN readers rd ON rd.id = r.reader_id
    WHERE 1=1${readerFilter}
  `).all(...readerParams);
  const readingById = new Map(allReadings.map((r) => [r.id, r]));
  const relevantReadingIds = new Set([...readingsInRange.map((r) => r.id), ...sessionReadingIds]);

  const bookAgg = new Map();
  for (const rid of relevantReadingIds) {
    const r = readingById.get(rid);
    if (!r) continue;
    if (!bookAgg.has(r.book_id)) {
      bookAgg.set(r.book_id, {
        book_id: r.book_id, title: r.title, authors: r.authors, category: r.category, publisher: r.publisher,
        cover_file: r.cover_file, isbn: r.isbn, book_pages: r.book_pages,
        reading_count: 0, finished_count: 0, session_count: 0, minutes: 0, pages_read: 0,
        last_read: '', readers: new Map(), reading_ids: [], latest_progress: 0,
      });
    }
    const a = bookAgg.get(r.book_id);
    a.reading_count += 1;
    a.reading_ids.push(r.id);
    if (r.finished_at && r.finished_at >= from && r.finished_at <= to) a.finished_count += 1;
    a.latest_progress = Math.max(a.latest_progress, r.progress || 0);
    if (!a.readers.has(r.reader_id)) a.readers.set(r.reader_id, { id: r.reader_id, name: r.reader_name, color: r.reader_color, emoji: r.reader_emoji });
  }
  const bookSessions = new Map();
  for (const s of sessionRows) {
    if (!bookSessions.has(s.book_id)) bookSessions.set(s.book_id, []);
    bookSessions.get(s.book_id).push(s);
  }
  for (const [bookId, a] of bookAgg) {
    const list = bookSessions.get(bookId) || [];
    a.session_count = list.length;
    a.minutes = list.reduce((x, s) => x + (s.minutes || 0), 0);
    a.pages_read = list.reduce((x, s) => x + (s.pages_read || 0), 0);
    a.last_read = list.length ? list[list.length - 1].date : '';
  }
  const topBooks = [...bookAgg.values()]
    .map((a) => ({ ...a, readers: [...a.readers.values()], latest_progress: round(a.latest_progress, 0) }))
    .sort((a, b) => b.reading_count - a.reading_count || b.minutes - a.minutes || b.session_count - a.session_count);

  // Reader breakdown
  const readerMap = new Map(readers.map((r) => [r.id, { id: r.id, name: r.name, relation: r.relation, color: r.color, emoji: r.emoji, minutes: 0, sessions: 0, pages: 0, finished: 0, active_dates: new Set() }]));
  for (const s of sessionRows) {
    const r = readerMap.get(s.reader_id);
    if (!r) continue;
    r.minutes += s.minutes || 0;
    r.sessions += 1;
    r.pages += s.pages_read || 0;
    r.active_dates.add(s.date);
  }
  for (const f of finishedRows) {
    const r = readerMap.get(f.reader_id);
    if (r) r.finished += 1;
  }
  const readerBreakdown = [...readerMap.values()]
    .filter((r) => (readerId ? r.id === Number(readerId) : true))
    .map((r) => ({ ...r, active_days: r.active_dates.size, active_dates: undefined, share: pct(r.minutes, totalMinutes) }))
    .sort((a, b) => b.minutes - a.minutes || b.finished - a.finished);

  // Metrics
  const prevMinutes = prevAgg.minutes || 0;
  const deltaPercent = prevMinutes > 0 ? round(((totalMinutes - prevMinutes) / prevMinutes) * 100, 0) : null;
  const finishedCount = finishedRows.length;

  // Yearly goal progress for selected reader
  let goal = null;
  if (selectedReader) {
    const year = today.slice(0, 4);
    const finishedThisYear = db.prepare(`
      SELECT COUNT(*) AS n FROM readings WHERE reader_id = ? AND status = 'finished' AND substr(finished_at,1,4) = ?
    `).get(selectedReader.id, year).n;
    goal = { year: Number(year), target: selectedReader.yearly_goal || 0, finished: finishedThisYear, percent: selectedReader.yearly_goal ? Math.min(100, round((finishedThisYear / selectedReader.yearly_goal) * 100, 0)) : 0 };
  }

  const metrics = {
    totalMinutes,
    totalSessions,
    totalPages,
    activeDays,
    days,
    activeRate: pct(activeDays, days),
    avgMinutesPerSession: totalSessions ? round(totalMinutes / totalSessions, 1) : 0,
    avgMinutesPerActiveDay: activeDays ? round(totalMinutes / activeDays, 1) : 0,
    finishedCount,
    startedCount,
    notesCount,
    currentStreak: streaks.current,
    longestStreak: streaks.longest,
    prevMinutes,
    deltaPercent,
    weekdayAvg,
    distinctBooks: topBooks.length,
    estimatedWords: Math.round(estimatedWords),
    finishedWords,
    finishedWordsKnown,
    pagesPerHour: pageSessionMinutes > 0 ? round((pageSessionPages / pageSessionMinutes) * 60, 1) : null,
    wordsPerMinute: pageSessionMinutes > 0 ? Math.round(estimatedWords / pageSessionMinutes) : null,
    soloMinutes: Math.round(modeMap.solo.minutes),
    togetherMinutes: Math.round(modeMap.together.minutes),
    audioMinutes: Math.round(modeMap.audio.minutes),
    togetherShare: pct(modeMap.together.minutes, totalMinutes),
    soloShare: pct(modeMap.solo.minutes, totalMinutes),
    companionMinutes: Math.round(companionMinutes),
    partnerAccompanyMinutes: Math.round(partnerAccompanyMinutes),
    reviewsCount: db.prepare(`SELECT COUNT(*) AS n FROM readings r WHERE trim(r.review) <> '' AND r.finished_at BETWEEN ? AND ?${readerFilter}`).get(from, to, ...readerParams).n,
  };

  const insights = buildInsights({
    metrics, weekday, timeOfDay, categories, topBooks, finishedCount, selectedReader, totalMinutes, activeDays, days,
  });

  return {
    range: { from, to, days, prevFrom, prevTo, readerId: readerId ? Number(readerId) : null, reader: selectedReader },
    metrics,
    daily,
    heatmap,
    weekly,
    monthly,
    weekday,
    timeOfDay,
    categories,
    topBooks,
    finishedBooks: finishedRows,
    readerBreakdown,
    modeBreakdown,
    stalledReadings: computeStalledReadings(db, { readerId: readerId ? Number(readerId) : null, asOf: to, days: 14 }).slice(0, 8),
    goal,
    insights,
    generatedAt: new Date().toISOString(),
  };
}

function buildInsights({ metrics, weekday, timeOfDay, categories, topBooks, finishedCount, selectedReader, totalMinutes, activeDays, days }) {
  const who = selectedReader ? selectedReader.name : '全家';
  const out = [];
  if (!totalMinutes) {
    return [
      { icon: 'sprout', title: '这段时间还没有阅读记录', text: `为${who}记录一次阅读，或把日期范围调宽一些，阅读规律就会慢慢浮现。` },
    ];
  }

  // 1. Weekend vs weekday
  const weekdayAvg = (weekday[0].avg_minutes + weekday[1].avg_minutes + weekday[2].avg_minutes + weekday[3].avg_minutes + weekday[4].avg_minutes) / 5;
  const weekendAvg = (weekday[5].avg_minutes + weekday[6].avg_minutes) / 2;
  if (weekendAvg > 0 && weekdayAvg > 0) {
    const ratio = weekendAvg / weekdayAvg;
    if (ratio >= 1.2) {
      out.push({ icon: 'calendar', title: '周末是阅读主场', text: `周末日均阅读 ${round(weekendAvg, 0)} 分钟，是工作日（${round(weekdayAvg, 0)} 分钟）的 ${round(ratio, 1)} 倍。` });
    } else if (ratio <= 0.83) {
      out.push({ icon: 'calendar', title: '工作日读得更勤', text: `工作日日均 ${round(weekdayAvg, 0)} 分钟，比周末的 ${round(weekendAvg, 0)} 分钟更稳定。` });
    } else {
      out.push({ icon: 'calendar', title: '阅读节奏很均衡', text: `工作日日均 ${round(weekdayAvg, 0)} 分钟，周末日均 ${round(weekendAvg, 0)} 分钟，几乎每天都能翻开书。` });
    }
  } else {
    const top = [...weekday].sort((a, b) => b.minutes - a.minutes)[0];
    if (top && top.minutes > 0) out.push({ icon: 'calendar', title: `${top.label}读得最多`, text: `${top.label}共阅读 ${top.minutes} 分钟，是这段时间最投入的一天。` });
  }

  // 2. Time of day
  const known = timeOfDay.filter((b) => b.key !== 'unknown' && b.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  if (known.length && known[0].share >= 30) {
    const b = known[0];
    out.push({ icon: 'clock', title: `偏爱${b.label}阅读`, text: `${b.label}（${b.range}）贡献了 ${b.share}% 的阅读时长，是最容易进入状态的时间段。` });
  }

  // 3. Top book
  if (topBooks.length) {
    const mostRead = [...topBooks].sort((a, b) => b.reading_count - a.reading_count || b.minutes - a.minutes)[0];
    if (mostRead.reading_count >= 2) {
      out.push({ icon: 'repeat', title: '反复翻开的那一本', text: `《${mostRead.title}》共读了 ${mostRead.reading_count} 次${mostRead.minutes ? `，累计 ${mostRead.minutes} 分钟` : ''}，是${who}最放不下的书。` });
    } else {
      const longest = [...topBooks].sort((a, b) => b.minutes - a.minutes)[0];
      out.push({ icon: 'book', title: '投入最多的一本书', text: `《${longest.title}》累计阅读 ${longest.minutes} 分钟${longest.reading_count > 1 ? `，分 ${longest.reading_count} 次阅读` : ''}。` });
    }
  }

  // 4. Category
  if (categories.length && categories[0].share >= 25) {
    const c = categories[0];
    out.push({ icon: 'library', title: `偏爱「${c.category}」`, text: `「${c.category}」类书籍占了 ${c.share}% 的阅读时长，共 ${c.minutes} 分钟、${c.books} 本书。` });
  }

  // 5. Finished pace
  if (finishedCount > 0) {
    const per = round(days / finishedCount, 1);
    out.push({ icon: 'award', title: `读完 ${finishedCount} 本书`, text: `平均每 ${per} 天读完一本；这段时间共翻开 ${metrics.distinctBooks} 本书。` });
  } else {
    out.push({ icon: 'bookmark', title: '正在积累中', text: `这段时间翻开了 ${metrics.distinctBooks} 本书，还没有标记读完的书。读完时在阅读记录里点一下「标记读完」即可。` });
  }

  // 6. Consistency / streak
  if (metrics.currentStreak >= 2) {
    out.push({ icon: 'flame', title: `已连续阅读 ${metrics.currentStreak} 天`, text: `${days} 天里有 ${activeDays} 天在读书，累计 ${totalMinutes} 分钟；连续阅读的势头正盛。` });
  } else if (metrics.activeRate >= 50) {
    out.push({ icon: 'flame', title: '阅读习惯很稳定', text: `${days} 天里有 ${activeDays} 天翻开过书（${metrics.activeRate}%），平均每个阅读日 ${metrics.avgMinutesPerActiveDay} 分钟。` });
  } else if (metrics.activeRate < 20) {
    out.push({ icon: 'sprout', title: '可以再规律一点', text: `这段时间有 ${activeDays} 天在阅读，占比 ${metrics.activeRate}%。试试把阅读放在固定的时间，比如睡前 20 分钟。` });
  } else {
    out.push({ icon: 'flame', title: '保持得不错', text: `${days} 天里有 ${activeDays} 天在阅读，平均每次 ${metrics.avgMinutesPerSession} 分钟。` });
  }

  if (metrics.togetherShare >= 20) {
    out.push({
      icon: 'heart',
      title: selectedReader ? '亲子共读与陪伴' : '一起读书的时光',
      text: selectedReader
        ? `${who}的阅读中有 ${metrics.togetherShare}% 是共读时光${metrics.companionMinutes ? `；另有 ${metrics.companionMinutes} 分钟作为陪伴者与他人共读` : ''}。`
        : `全家共读时光共 ${metrics.togetherMinutes} 分钟，占阅读时长的 ${metrics.togetherShare}%。`,
    });
  }

  return out;
}

module.exports = { computeAnalytics, TIME_BUCKETS, WEEKDAYS };
