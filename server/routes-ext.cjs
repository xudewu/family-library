'use strict';

const { isValidDateStr, nowISO, todayStr, parseJSON } = require('./db.cjs');
const {
  SHELF_STATE_LABEL, OWNERSHIP_LABEL, MODE_LABEL, MILESTONE_CATEGORIES,
  listPlans, computeCollectionStats, computeJourney,
} = require('./library-ext.cjs');

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

function str(v, max = 4000) {
  return v == null ? '' : String(v).trim().slice(0, max);
}

function nullableInt(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function nullableIntRange(v, min, max, label) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) throw httpError(400, `${label}格式不正确`);
  return clamp(Math.round(n), min, max);
}

function nonNegInt(v, max, label) {
  if (v === '' || v == null) return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw httpError(400, `${label}应为 0–${max} 的整数`);
  return Math.round(n);
}

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function reviewDto(row, readersMap) {
  return { ...row, reader: row.reader_id ? readersMap.get(row.reader_id) || null : null };
}

function registerExtendedRoutes(api, { db }) {
  const getReadersMap = () => {
    const m = new Map();
    for (const r of db.prepare('SELECT id, name, relation, color, emoji FROM readers').all()) {
      m.set(r.id, { id: r.id, name: r.name, relation: r.relation, color: r.color, emoji: r.emoji });
    }
    return m;
  };

  /* ----------------------------- 阅读计划 / 待读队列 / 周期目标 ----------------------------- */

  api.get('/plans', (req, res) => {
    res.json(listPlans(db));
  });

  function validatePlan(body, existing = null) {
    const merged = {
      kind: existing?.kind || 'plan',
      title: existing?.title || '',
      book_id: existing?.book_id ?? null,
      reader_id: existing?.reader_id ?? null,
      start_date: existing?.start_date || '',
      end_date: existing?.end_date || '',
      target_pages: existing?.target_pages ?? null,
      target_minutes: existing?.target_minutes ?? 0,
      target_books: existing?.target_books ?? 0,
      target_days: existing?.target_days ?? 0,
      base_progress: existing?.base_progress ?? 0,
      priority: existing?.priority ?? 2,
      status: existing?.status || 'active',
      note: existing?.note || '',
    };
    const has = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);

    if (has('kind') || !existing) {
      merged.kind = str(body?.kind, 20) || 'plan';
      if (!['queue', 'plan', 'goal'].includes(merged.kind)) throw httpError(400, '计划类型无效');
    }
    if (has('book_id')) merged.book_id = body.book_id ? Number(body.book_id) : null;
    if (has('reader_id')) merged.reader_id = body.reader_id ? Number(body.reader_id) : null;

    let book = null;
    if (merged.book_id) {
      book = db.prepare('SELECT * FROM books WHERE id = ?').get(merged.book_id);
      if (!book) throw httpError(404, '计划关联的图书不存在');
    } else if (merged.kind !== 'goal') {
      throw httpError(400, '读书计划或待读队列需要选择一本书');
    }

    if (merged.reader_id && !db.prepare('SELECT id FROM readers WHERE id = ?').get(merged.reader_id)) {
      throw httpError(404, '计划关联的读者不存在');
    }

    for (const k of ['start_date', 'end_date']) {
      if (has(k)) {
        const v = str(body[k], 10);
        if (v && !isValidDateStr(v)) throw httpError(400, `${k === 'start_date' ? '开始' : '结束'}日期格式应为 YYYY-MM-DD`);
        merged[k] = v;
      }
    }
    if (merged.kind === 'plan' || merged.kind === 'goal') {
      if (!merged.start_date || !merged.end_date) throw httpError(400, '请填写计划的开始日期和结束日期');
    }
    if (merged.start_date && merged.end_date && merged.start_date > merged.end_date) {
      throw httpError(400, '开始日期不能晚于结束日期');
    }

    if (has('title')) merged.title = str(body.title, 160);
    if (!merged.title) merged.title = book ? book.title : '周期阅读目标';
    if (has('target_pages')) merged.target_pages = body.target_pages === '' || body.target_pages == null ? null : nullableIntRange(body.target_pages, 1, 1000000, '目标页数');
    if (has('target_minutes')) merged.target_minutes = nonNegInt(body.target_minutes, 10000000, '目标分钟数');
    if (has('target_books')) merged.target_books = nonNegInt(body.target_books, 10000, '目标本数');
    if (has('target_days')) merged.target_days = nonNegInt(body.target_days, 3660, '目标天数');

    if (merged.kind === 'goal' && !has('book_id')) merged.book_id = null;
    if (merged.kind === 'goal' && (!existing || (has('kind') && existing.kind !== 'goal'))) {
      if (!(merged.target_minutes > 0 || merged.target_books > 0 || merged.target_days > 0)) {
        throw httpError(400, '周期目标至少要设置时长、读完本数或阅读天数中的一项');
      }
    }
    if (merged.kind === 'goal' && existing && (has('target_minutes') || has('target_books') || has('target_days'))) {
      if (!(merged.target_minutes > 0 || merged.target_books > 0 || merged.target_days > 0)) {
        throw httpError(400, '周期目标至少要保留一项大于 0 的目标值');
      }
    }

    if (has('priority')) merged.priority = clamp(nullableInt(body.priority) ?? 2, 1, 3);
    if (has('status')) {
      merged.status = str(body.status, 20);
      if (!['active', 'done', 'paused', 'cancelled'].includes(merged.status)) throw httpError(400, '计划状态无效');
    }
    if (has('note')) merged.note = str(body.note, 3000);

    if (has('base_progress')) merged.base_progress = clamp(Number(body.base_progress) || 0, 0, 99);
    else if (!existing && book && merged.kind === 'plan') {
      // 默认以创建计划时已读到的进度为基线，目标页数只算剩余部分
      const base = db.prepare(`
        SELECT r.progress FROM readings r WHERE r.book_id = ? AND (? IS NULL OR r.reader_id = ?) AND r.status <> 'abandoned'
        ORDER BY (r.status = 'reading') DESC, started_at DESC LIMIT 1
      `).get(book.id, merged.reader_id, merged.reader_id);
      merged.base_progress = base ? Number(base.progress) || 0 : 0;
    }
    return merged;
  }

  api.post('/plans', (req, res) => {
    const d = validatePlan(req.body || {});
    const now = nowISO();
    const r = db.prepare(`
      INSERT INTO reading_plans(kind, title, book_id, reader_id, start_date, end_date, target_pages, target_minutes, target_books, target_days, base_progress, priority, status, note, created_at, updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(d.kind, d.title, d.book_id, d.reader_id, d.start_date, d.end_date, d.target_pages, d.target_minutes, d.target_books, d.target_days, d.base_progress, d.priority, d.status, d.note, now, now);
    const items = listPlans(db).items;
    res.status(201).json({ item: items.find((x) => x.id === Number(r.lastInsertRowid)) });
  });

  api.put('/plans/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM reading_plans WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '阅读计划不存在');
    const d = validatePlan(req.body || {}, existing);
    db.prepare(`
      UPDATE reading_plans SET kind=?, title=?, book_id=?, reader_id=?, start_date=?, end_date=?, target_pages=?, target_minutes=?, target_books=?, target_days=?, base_progress=?, priority=?, status=?, note=?, updated_at=? WHERE id=?
    `).run(d.kind, d.title, d.book_id, d.reader_id, d.start_date, d.end_date, d.target_pages, d.target_minutes, d.target_books, d.target_days, d.base_progress, d.priority, d.status, d.note, nowISO(), id);
    res.json({ item: listPlans(db).items.find((x) => x.id === id) });
  });

  api.delete('/plans/:id', (req, res) => {
    const r = db.prepare('DELETE FROM reading_plans WHERE id = ?').run(Number(req.params.id));
    if (!r.changes) throw httpError(404, '阅读计划不存在');
    res.json({ ok: true });
  });

  /* ----------------------------- 藏书盘点与阅读历程 ----------------------------- */

  api.get('/collection/stats', (req, res) => {
    res.json(computeCollectionStats(db));
  });

  api.get('/journey', (req, res) => {
    const readerId = req.query.readerId ? Number(req.query.readerId) : null;
    res.json(computeJourney(db, readerId));
  });

  /* ----------------------------- 成长里程碑（家长手记） ----------------------------- */

  api.get('/milestones', (req, res) => {
    const rows = req.query.readerId
      ? db.prepare('SELECT * FROM milestones WHERE reader_id = ? ORDER BY date DESC, id DESC').all(Number(req.query.readerId))
      : db.prepare('SELECT * FROM milestones ORDER BY date DESC, id DESC').all();
    res.json({ items: rows });
  });

  function validateMilestone(body, existing = null) {
    const out = {
      reader_id: existing?.reader_id || Number(body.reader_id),
      book_id: existing ? (existing.book_id ?? null) : (body.book_id ? Number(body.book_id) : null),
      date: existing?.date || str(body.date, 10) || todayStr(),
      title: existing?.title || str(body.title, 120),
      category: existing?.category || str(body.category, 30) || 'custom',
      note: existing?.note || str(body.note, 4000),
    };
    if (Object.prototype.hasOwnProperty.call(body || {}, 'reader_id')) out.reader_id = Number(body.reader_id);
    if (Object.prototype.hasOwnProperty.call(body || {}, 'book_id')) out.book_id = body.book_id ? Number(body.book_id) : null;
    if (Object.prototype.hasOwnProperty.call(body || {}, 'date')) out.date = str(body.date, 10);
    if (Object.prototype.hasOwnProperty.call(body || {}, 'title')) out.title = str(body.title, 120);
    if (Object.prototype.hasOwnProperty.call(body || {}, 'category')) out.category = str(body.category, 30) || 'custom';
    if (Object.prototype.hasOwnProperty.call(body || {}, 'note')) out.note = str(body.note, 4000);

    if (!out.reader_id || !db.prepare('SELECT id FROM readers WHERE id = ?').get(out.reader_id)) throw httpError(400, '请选择里程碑对应的家人');
    if (!out.title) throw httpError(400, '请填写里程碑标题');
    if (!isValidDateStr(out.date)) throw httpError(400, '日期格式应为 YYYY-MM-DD');
    if (out.date > todayStr()) throw httpError(400, '里程碑日期不能晚于今天');
    if (!Object.prototype.hasOwnProperty.call(MILESTONE_CATEGORIES, out.category)) out.category = 'custom';
    if (out.book_id && !db.prepare('SELECT id FROM books WHERE id = ?').get(out.book_id)) throw httpError(400, '关联的图书不存在');
    return out;
  }

  api.post('/milestones', (req, res) => {
    const d = validateMilestone(req.body || {});
    const r = db.prepare('INSERT INTO milestones(reader_id, book_id, date, title, category, note, created_at) VALUES(?,?,?,?,?,?,?)')
      .run(d.reader_id, d.book_id, d.date, d.title, d.category, d.note, nowISO());
    res.status(201).json({ item: db.prepare('SELECT * FROM milestones WHERE id = ?').get(Number(r.lastInsertRowid)) });
  });

  api.put('/milestones/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM milestones WHERE id = ?').get(id);
    if (!existing) throw httpError(404, '里程碑不存在');
    const d = validateMilestone(req.body || {}, existing);
    db.prepare('UPDATE milestones SET reader_id=?, book_id=?, date=?, title=?, category=?, note=? WHERE id=?')
      .run(d.reader_id, d.book_id, d.date, d.title, d.category, d.note, id);
    res.json({ item: db.prepare('SELECT * FROM milestones WHERE id = ?').get(id) });
  });

  api.delete('/milestones/:id', (req, res) => {
    const r = db.prepare('DELETE FROM milestones WHERE id = ?').run(Number(req.params.id));
    if (!r.changes) throw httpError(404, '里程碑不存在');
    res.json({ ok: true });
  });

  /* ----------------------------- 周期复盘 ----------------------------- */

  api.get('/reviews', (req, res) => {
    const rows = db.prepare('SELECT * FROM reviews ORDER BY end_date DESC, id DESC LIMIT 200').all();
    const rm = getReadersMap();
    let items = rows.map((r) => reviewDto(r, rm));
    if (req.query.readerId && req.query.readerId !== 'all') {
      items = items.filter((r) => String(r.reader_id || '') === String(req.query.readerId));
    }
    res.json({ items });
  });

  api.post('/reviews', (req, res) => {
    const body = req.body || {};
    const startDate = str(body.start_date, 10);
    const endDate = str(body.end_date, 10);
    if (!isValidDateStr(startDate) || !isValidDateStr(endDate)) throw httpError(400, '复盘开始与结束日期格式应为 YYYY-MM-DD');
    if (startDate > endDate) throw httpError(400, '复盘开始日期不能晚于结束日期');
    const readerId = body.reader_id ? Number(body.reader_id) : null;
    if (readerId && !db.prepare('SELECT id FROM readers WHERE id = ?').get(readerId)) throw httpError(404, '读者不存在');
    const days = Math.round((new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`)) / 86400000) + 1;
    let periodType = str(body.period_type, 20) || (days <= 8 ? 'weekly' : days <= 32 ? 'monthly' : days >= 350 ? 'yearly' : 'custom');
    if (!['weekly', 'monthly', 'yearly', 'custom'].includes(periodType)) periodType = 'custom';

    const summary = str(body.summary, 20000);
    const highlights = str(body.highlights, 12000);
    const nextGoal = str(body.next_goal, 12000);
    const now = nowISO();
    const found = db.prepare('SELECT * FROM reviews WHERE start_date = ? AND end_date = ? AND COALESCE(reader_id, 0) = COALESCE(?, 0) LIMIT 1').get(startDate, endDate, readerId);
    let id;
    if (found) {
      db.prepare('UPDATE reviews SET period_type=?, summary=?, highlights=?, next_goal=?, updated_at=? WHERE id=?').run(periodType, summary, highlights, nextGoal, now, found.id);
      id = found.id;
    } else {
      const r = db.prepare('INSERT INTO reviews(period_type, start_date, end_date, reader_id, summary, highlights, next_goal, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(periodType, startDate, endDate, readerId, summary, highlights, nextGoal, now, now);
      id = Number(r.lastInsertRowid);
    }
    res.json({ item: reviewDto(db.prepare('SELECT * FROM reviews WHERE id = ?').get(id), getReadersMap()), updated: Boolean(found) });
  });

  api.delete('/reviews/:id', (req, res) => {
    const r = db.prepare('DELETE FROM reviews WHERE id = ?').run(Number(req.params.id));
    if (!r.changes) throw httpError(404, '复盘记录不存在');
    res.json({ ok: true });
  });

  /* ----------------------------- 阅读场次导出 ----------------------------- */

  api.get('/export/sessions.csv', (req, res) => {
    const rows = db.prepare(`
      SELECT s.*, r.reader_id, r.book_id, r.rating, b.title, b.isbn, b.word_count, b.pages AS book_pages,
             rd.name AS reader_name, pr.name AS partner_name
      FROM sessions s JOIN readings r ON r.id = s.reading_id JOIN books b ON b.id = r.book_id
      JOIN readers rd ON rd.id = r.reader_id LEFT JOIN readers pr ON pr.id = s.partner_reader_id
      ORDER BY s.date DESC, s.id DESC
    `).all();
    const header = ['日期', '开始时间', '读者', '书名', 'ISBN', '阅读分钟', '阅读页数', '起始页', '读至页', '当时进度%', '阅读方式', '共读搭档', '估算阅读字数', '感想笔记', '摘抄'];
    const body = rows.map((s) => [
      s.date, s.start_time, s.reader_name, s.title, s.isbn || '', s.minutes, s.pages_read, s.from_page ?? '', s.to_page ?? '',
      s.progress == null ? '' : Math.round(s.progress * 10) / 10, MODE_LABEL[s.mode] || s.mode, s.partner_name || '',
      s.book_pages > 0 && s.word_count > 0 ? Math.round((s.pages_read / s.book_pages) * s.word_count) : '', s.note, s.quote,
    ]);
    const csv = [header, ...body].map((r) => r.map(csvCell).join(',')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="family-shelf-sessions-${todayStr()}.csv"`);
    res.send(Buffer.from(`\uFEFF${csv}`, 'utf8'));
  });

  return { SHELF_STATE_LABEL, OWNERSHIP_LABEL };
}

module.exports = { registerExtendedRoutes };
