import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Clock, PenLine, Quote, AlertCircle, CheckCircle2, ArrowRight, Trash2, BookMarked, Headphones, Users } from 'lucide-react';
import { api } from '../api.js';
import { Modal, Spinner, Avatar, BookCover, Field, ProgressBar, EmptyState } from './ui.jsx';
import { todayStr, nowTime, fmtDate, relativeDate, formatMinutes, STATUS_LABEL, MODE_LABEL } from '../utils.js';

/* ------------------------- 开始一次新的阅读 ------------------------- */

export function StartReadingModal({ open, onClose, book, readers = [], defaultReaderId = null, onSaved, onNeedLog, toast }) {
  const [readerId, setReaderId] = useState('');
  const [startedAt, setStartedAt] = useState(todayStr());
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [conflictId, setConflictId] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setReaderId(String(defaultReaderId || readers[0]?.id || ''));
    setStartedAt(todayStr());
    setProgress(0);
    setError('');
    setConflictId(null);
    setSaving(false);
  }, [open, defaultReaderId, readers]);

  if (!book) return null;

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!readerId) { setError('请选择一位读者'); return; }
    setSaving(true);
    setError('');
    setConflictId(null);
    try {
      const res = await api('/readings', { method: 'POST', body: { book_id: book.id, reader_id: Number(readerId), started_at: startedAt, progress: Number(progress) || 0 } });
      toast?.(`已为${res.item.reader.name}开始阅读《${book.title}》`, 'success');
      onSaved?.(res.item);
      onClose?.();
    } catch (err) {
      setError(err.message || '创建阅读记录失败');
      if (err.code === 'ACTIVE_READING_EXISTS' && err.data?.existingReadingId) setConflictId(err.data.existingReadingId);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title="开始阅读"
      subtitle="选一位家人，从今天开始记录这本书的阅读旅程"
      size="md"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
          <button type="submit" form="start-reading-form" className="btn btn-primary" disabled={saving || !readerId}>
            {saving ? <Spinner size={16} /> : <BookOpen size={16} />}{saving ? '正在开始…' : '开始阅读'}
          </button>
        </>
      )}
    >
      <form id="start-reading-form" className="start-reading" onSubmit={submit}>
        <div className="mini-book-row">
          <BookCover book={book} className="mini-book-cover" />
          <div>
            <span className="eyebrow">准备开始阅读</span>
            <h4>{book.title}</h4>
            <p>{book.authors || '作者未知'}{book.publisher ? ` · ${book.publisher}` : ''}{book.pages ? ` · ${book.pages} 页` : ''}</p>
          </div>
        </div>
        <div className="field">
          <span className="field-label">谁开始读？<i>*</i></span>
          <div className="reader-pick-grid">
            {readers.map((r) => (
              <button type="button" key={r.id} className={`reader-pick ${String(r.id) === String(readerId) ? 'active' : ''}`} onClick={() => setReaderId(String(r.id))}>
                <Avatar reader={r} size={34} />
                <span><strong>{r.name}</strong><em>{r.relation || '家庭成员'}</em></span>
                {String(r.id) === String(readerId) && <CheckCircle2 size={17} className="pick-check" />}
              </button>
            ))}
          </div>
        </div>
        <div className="form-grid two">
          <Field label="开始日期"><input type="date" className="input" value={startedAt} max={todayStr()} onChange={(e) => setStartedAt(e.target.value)} /></Field>
          <Field label="起始进度" hint={`${progress}%`}>
            <input type="range" className="range" min="0" max="100" step="1" value={progress} onChange={(e) => setProgress(Number(e.target.value))} />
          </Field>
        </div>
        <p className="form-note">{progress >= 100 ? '进度 100% 会直接标记为「已读完」。' : progress > 0 ? `已经读过 ${progress}%，之后可以继续记录每次阅读。` : '从第一页开始。读完之后，随时回来记录进度、时间和感想。'}</p>
        {error && (
          <div className="inline-alert error">
            <AlertCircle size={16} />
            <div>
              <span>{error}</span>
              {conflictId && (
                <div className="alert-actions">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => { const id = conflictId; onClose?.(); onNeedLog?.(id); }}>去记录这次阅读<ArrowRight size={14} /></button>
                </div>
              )}
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------- 记录一次阅读 / 编辑场次 ------------------------- */

export function LogSessionModal({ open, onClose, reading = null, readingId = null, session = null, initial = null, readers = [], onOpenReview, onSaved, toast }) {
  const isEdit = Boolean(session);
  const fixedReading = Boolean(reading);
  const [allReadings, setAllReadings] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [date, setDate] = useState(todayStr());
  const [startTime, setStartTime] = useState(nowTime());
  const [minutes, setMinutes] = useState('25');
  const [toPage, setToPage] = useState('');
  const [progress, setProgress] = useState('');
  const [mode, setMode] = useState('solo');
  const [partnerId, setPartnerId] = useState('');
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState('');
  const [finish, setFinish] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [lastEdited, setLastEdited] = useState('progress');

  useEffect(() => {
    if (!open) return;
    setError('');
    setSaving(false);
    setLastEdited('progress');
    if (session) {
      setDate(session.date || todayStr());
      setStartTime(session.start_time || '');
      setMinutes(String(session.minutes || 25));
      setToPage(session.to_page == null ? '' : String(session.to_page));
      setProgress(session.progress == null ? '' : String(session.progress));
      setMode(session.mode || 'solo');
      setPartnerId(session.partner_reader_id ? String(session.partner_reader_id) : '');
      setNote(session.note || '');
      setQuote(session.quote || '');
      setFinish(false);
    } else {
      setDate(initial?.date || todayStr());
      setStartTime(initial?.startTime || nowTime());
      setMinutes(String(initial?.minutes || 25));
      setToPage(initial?.toPage != null ? String(initial.toPage) : '');
      setProgress(initial?.progress != null ? String(initial.progress) : '');
      setMode(initial?.mode || 'solo');
      setPartnerId(initial?.partnerId ? String(initial.partnerId) : '');
      setNote('');
      setQuote('');
      setFinish(false);
    }
    if (fixedReading) {
      setSelectedId(String(reading?.id || readingId || ''));
    } else {
      setSelectedId('');
      setLoadingList(true);
      api('/readings').then((res) => {
        const list = res.items || [];
        setAllReadings(list);
        const wanted = initial?.readingId ? list.find((r) => String(r.id) === String(initial.readingId)) : null;
        const active = wanted || list.find((r) => r.status === 'reading') || list[0];
        if (active) setSelectedId(String(active.id));
      }).catch((err) => setError(err.message)).finally(() => setLoadingList(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, session, reading?.id, readingId, initial]);

  const current = useMemo(() => {
    if (fixedReading) return reading;
    return allReadings.find((r) => String(r.id) === String(selectedId)) || null;
  }, [fixedReading, reading, allReadings, selectedId]);

  const pages = current?.book?.pages || 0;
  const prevPage = current?.current_page || 0;
  const prevProgress = current?.progress || 0;

  const onPageChange = (v) => {
    setToPage(v);
    setLastEdited('page');
    if (v === '' || !pages) { if (v === '') setProgress(''); return; }
    const p = Math.min(100, Math.max(0, Math.round((Number(v) / pages) * 1000) / 10));
    setProgress(String(p));
    if (p >= 100) setFinish(true);
  };

  const onProgressChange = (v) => {
    setProgress(v);
    setLastEdited('progress');
    if (v === '' || !pages) { if (v === '') setToPage(''); return; }
    const page = Math.round((Number(v) / 100) * pages);
    setToPage(String(page));
    if (Number(v) >= 100) setFinish(true);
  };

  const computedPages = useMemo(() => {
    if (!current) return 0;
    if (toPage !== '' && lastEdited === 'page') return Math.max(0, Number(toPage) - prevPage);
    if (progress !== '' && pages) return Math.max(0, Math.round(((Number(progress) - prevProgress) / 100) * pages));
    if (toPage !== '') return Math.max(0, Number(toPage) - prevPage);
    return 0;
  }, [current, toPage, progress, lastEdited, pages, prevPage, prevProgress]);

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!current) { setError('请先选择一条阅读记录'); return; }
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins < 1 || mins > 1440) { setError('阅读时长应为 1–1440 分钟'); return; }
    if (toPage !== '' && Number(toPage) < 0) { setError('页码不能小于 0'); return; }
    if (toPage !== '' && pages && Number(toPage) > pages) { setError(`页码不能超过这本书的 ${pages} 页`); return; }
    setSaving(true);
    setError('');
    const body = {
      date,
      start_time: startTime || '',
      minutes: Math.round(mins),
      note: note.trim(),
      quote: quote.trim(),
      mode,
      partner_reader_id: mode === 'together' && partnerId && Number(partnerId) !== Number(current.reader_id) ? Number(partnerId) : null,
    };
    if (toPage !== '') body.to_page = Number(toPage);
    if (progress !== '') body.progress = Math.min(100, Math.max(0, Number(progress)));
    if (isEdit) {
      if (lastEdited === 'page' && toPage !== '') {
        const base = session.from_page != null ? session.from_page : Math.max(0, Number(toPage) - (session.pages_read || 0));
        body.pages_read = Math.max(0, Number(toPage) - base);
      } else if (lastEdited === 'progress' && progress !== '' && pages) {
        body.pages_read = Math.max(0, Math.round(((Number(progress) - (session.progress != null ? Number(session.progress) : 0)) / 100) * pages));
      }
      try {
        const res = await api(`/sessions/${session.id}`, { method: 'PUT', body });
        toast?.('阅读记录已更新', 'success');
        onSaved?.(res.item);
        onClose?.();
      } catch (err) {
        setError(err.message || '保存失败');
      } finally {
        setSaving(false);
      }
      return;
    }
    if (computedPages > 0) body.pages_read = computedPages;
    if (finish) body.finish = true;
    try {
      const res = await api(`/readings/${current.id}/sessions`, { method: 'POST', body });
      const finishedNow = finish || (progress !== '' && Number(progress) >= 100);
      toast?.(finishedNow ? `太棒了！《${current.book.title}》已标记为读完` : `已记录 ${Math.round(mins)} 分钟阅读`, 'success');
      onSaved?.(res.item);
      onClose?.();
    } catch (err) {
      setError(err.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const title = isEdit ? '编辑阅读记录' : (note || quote ? '记录阅读与感想' : '记录一次阅读');
  const willFinish = finish || (progress !== '' && Number(progress) >= 100);

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title={title}
      subtitle={current ? `${current.reader?.name || ''} · 《${current.book?.title || ''}》` : '把这次翻开书的时间、进度和想法记下来'}
      size="md"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
          <button type="submit" form="log-session-form" className="btn btn-primary" disabled={saving || !current}>
            {saving ? <Spinner size={16} /> : <PenLine size={16} />}{saving ? '正在保存…' : (isEdit ? '保存修改' : (willFinish ? '保存并标记读完' : '保存这次阅读'))}
          </button>
        </>
      )}
    >
      {loadingList ? (
        <div className="loading-block"><Spinner size={22} /><span>正在读取阅读记录…</span></div>
      ) : (!fixedReading && allReadings.length === 0) ? (
        <EmptyState icon={BookOpen} title="还没有可以记录的阅读" text="请先到藏书中打开一本书，点击「开始阅读」，再回来记录。" compact />
      ) : (
        <form id="log-session-form" className="session-form" onSubmit={submit}>
          {!fixedReading && (
            <Field label="记录哪一次阅读？" required>
              <select className="input select" value={selectedId} onChange={(e) => { setSelectedId(e.target.value); setToPage(''); setProgress(''); setFinish(false); }}>
                {allReadings.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.reader?.name} · 《{r.book?.title}》 · {STATUS_LABEL[r.status]}{r.status === 'finished' ? '（可补记感想）' : `（${r.progress}%）`}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {current && (
            <div className="session-book-strip">
              <BookCover book={current.book} className="session-book-cover" />
              <div className="session-book-info">
                <strong>{current.book.title}</strong>
                <span>{current.reader?.name} · {STATUS_LABEL[current.status]} · 当前 {current.progress}%{current.book.pages ? ` · ${current.current_page}/${current.book.pages} 页` : ''}</span>
                <ProgressBar value={current.progress} thin />
              </div>
              <div className="session-prev">{current.last_read ? `上次阅读 ${relativeDate(current.last_read)}` : '还没有阅读场次'}</div>
            </div>
          )}

          <div className="form-grid three">
            <Field label="日期" required><input type="date" className="input" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field label="开始时间" hint="用于分析时段"><input type="time" className="input" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></Field>
            <Field label="读了多久" required hint="分钟">
              <input type="number" className="input" min="1" max="1440" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
            </Field>
          </div>
          <div className="time-chips">
            {[10, 15, 20, 25, 30, 45, 60, 90].map((m) => (
              <button type="button" key={m} className={Number(minutes) === m ? 'active' : ''} onClick={() => setMinutes(String(m))}>{m} 分钟</button>
            ))}
          </div>

          <Field label="阅读方式" hint="区分孩子自己读和家长陪着读">
            <div className="segmented mode-segmented">
              <button type="button" className={mode === 'solo' ? 'active' : ''} onClick={() => setMode('solo')}>自主阅读</button>
              <button type="button" className={mode === 'together' ? 'active' : ''} onClick={() => setMode('together')}>亲子共读 / 伴读</button>
              <button type="button" className={mode === 'audio' ? 'active' : ''} onClick={() => setMode('audio')}><Headphones size={13} />听有声书</button>
            </div>
          </Field>
          {mode === 'together' && (
            <Field label="谁陪着一起读？" hint="计入这位陪伴者的陪伴时长">
              <select className="input select" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                <option value="">不指定陪伴者（仅标记为共读）</option>
                {readers.filter((r) => Number(r.id) !== Number(current?.reader_id)).map((r) => (
                  <option key={r.id} value={r.id}>{r.name}{r.relation ? `（${r.relation}）` : ''}</option>
                ))}
              </select>
            </Field>
          )}

          <div className="progress-edit">
            <Field label="读到哪里了" hint={pages ? `全书 ${pages} 页` : '页数未知时可填进度'}>
              <div className="input-suffix">
                <input type="number" className="input" min="0" max={pages || 99999} placeholder={prevPage ? `上次 ${prevPage}` : '页码'} value={toPage} onChange={(e) => onPageChange(e.target.value)} />
                <span>页</span>
              </div>
            </Field>
            <Field label="阅读进度" hint={`${progress === '' ? current?.progress || 0 : progress}%`}>
              <div className="input-suffix">
                <input type="number" className="input" min="0" max="100" step="0.1" placeholder={String(current?.progress ?? 0)} value={progress} onChange={(e) => onProgressChange(e.target.value)} />
                <span>%</span>
              </div>
            </Field>
          </div>
          {current && (progress !== '' || toPage !== '') && (
            <div className="progress-preview">
              <span>本次阅读约 <strong>{computedPages}</strong> 页</span>
              <span>进度 {prevProgress}% → <strong>{progress === '' ? prevProgress : Math.min(100, Number(progress))}%</strong></span>
              {willFinish && <span className="finish-hint"><CheckCircle2 size={14} />保存后标记为已读完</span>}
            </div>
          )}

          <Field label="这次阅读的感想 / 笔记" hint="可选">
            <textarea className="input textarea" rows="3" placeholder="读到了什么？有什么想法、疑问或触动……" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Field label="摘抄 / 金句" hint="可选">
            <div className="textarea-quote">
              <Quote size={16} />
              <textarea className="input textarea" rows="2" placeholder="记下让你想反复读的那句话" value={quote} onChange={(e) => setQuote(e.target.value)} />
            </div>
          </Field>

          {!isEdit && (
            <label className={`finish-check ${willFinish ? 'checked' : ''}`}>
              <input type="checkbox" checked={willFinish} onChange={(e) => setFinish(e.target.checked)} />
              <span><strong>这次读完了</strong><em>把这本书的这一次阅读标记为「已读完」，之后仍可继续写感想或再次阅读。</em></span>
            </label>
          )}

          {current && onOpenReview && (
            <button type="button" className="link-btn review-link-btn" onClick={() => { onClose?.(); onOpenReview({ reading: current }); }}>
              <BookMarked size={14} />这本书读完了？直接写「整本读后感与评分」（不用填分钟数）
            </button>
          )}

          {error && <div className="inline-alert error"><AlertCircle size={16} /><span>{error}</span></div>}
        </form>
      )}
    </Modal>
  );
}

/* ------------------------- 阅读记录设置（状态/评分/日期） ------------------------- */

export function ReadingSettingsModal({ open, onClose, reading, onSaved, onDeleted, toast }) {
  const [status, setStatus] = useState('reading');
  const [startedAt, setStartedAt] = useState('');
  const [finishedAt, setFinishedAt] = useState('');
  const [abandonedAt, setAbandonedAt] = useState('');
  const [review, setReview] = useState('');
  const [rating, setRating] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !reading) return;
    setStatus(reading.status);
    setStartedAt(reading.started_at || '');
    setFinishedAt(reading.finished_at || '');
    setAbandonedAt(reading.abandoned_at || todayStr());
    setReview(reading.review || '');
    setRating(reading.rating == null ? '' : String(reading.rating));
    setConfirmDelete(false);
    setError('');
    setSaving(false);
  }, [open, reading]);

  if (!reading) return null;

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const body = { status, started_at: startedAt, rating: rating === '' ? null : Number(rating), review: review.trim() };
      if (status === 'finished') body.finished_at = finishedAt || todayStr();
      if (status === 'abandoned') body.abandoned_at = abandonedAt || todayStr();
      const res = await api(`/readings/${reading.id}`, { method: 'PUT', body });
      toast?.('阅读记录已更新', 'success');
      onSaved?.(res.item);
      onClose?.();
    } catch (err) {
      setError(err.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    setError('');
    try {
      await api(`/readings/${reading.id}`, { method: 'DELETE' });
      toast?.('这次阅读记录已删除', 'success');
      onDeleted?.(reading);
      onClose?.();
    } catch (err) {
      setError(err.message || '删除失败');
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title="调整这次阅读"
      subtitle={`${reading.reader?.name} · 《${reading.book?.title}》`}
      size="sm"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>{saving ? <Spinner size={15} /> : null}{saving ? '保存中…' : '保存'}</button>
        </>
      )}
    >
      <div className="stack-16">
        <Field label="阅读状态">
          <div className="segmented wrap-seg">
            {['reading', 'paused', 'finished', 'abandoned'].map((s) => (
              <button type="button" key={s} className={status === s ? 'active' : ''} onClick={() => { setStatus(s); if (s === 'finished' && !finishedAt) setFinishedAt(todayStr()); if (s === 'abandoned' && !abandonedAt) setAbandonedAt(todayStr()); }}>{STATUS_LABEL[s]}</button>
            ))}
          </div>
          {status === 'abandoned' && <p className="form-note">「弃读」会单独归类，不再混入「正在读」，书籍进度也不会算作在读中。</p>}
        </Field>
        <div className="form-grid two">
          <Field label="开始日期"><input type="date" className="input" value={startedAt} max={todayStr()} onChange={(e) => setStartedAt(e.target.value)} /></Field>
          {status === 'abandoned' ? (
            <Field label="弃读日期"><input type="date" className="input" value={abandonedAt} max={todayStr()} onChange={(e) => setAbandonedAt(e.target.value)} /></Field>
          ) : (
            <Field label="读完日期" hint={status === 'finished' ? '' : '读完时自动填写'}>
              <input type="date" className="input" value={finishedAt} disabled={status !== 'finished'} max={todayStr()} onChange={(e) => setFinishedAt(e.target.value)} />
            </Field>
          )}
        </div>
        <Field label="整本读后感 / 评价" hint="可选，不生成虚假时长">
          <textarea className="input textarea" rows="3" value={review} onChange={(e) => setReview(e.target.value)} placeholder="为什么喜欢、为什么读不下去、最大的收获……" />
        </Field>
        <Field label="我的评分" hint="1–5 星，仅自己可见">
          <div className="rating-pick">
            {[1, 2, 3, 4, 5].map((n) => (
              <button type="button" key={n} className={Number(rating) >= n ? 'active' : ''} onClick={() => setRating(String(Number(rating) === n ? '' : n))} aria-label={`${n} 星`}>★</button>
            ))}
            <span>{rating ? `${rating} 星` : '暂不评分'}</span>
          </div>
        </Field>
        {error && <div className="inline-alert error"><AlertCircle size={16} /><span>{error}</span></div>}
        <div className="danger-zone">
          {!confirmDelete ? (
            <button type="button" className="link-btn danger" onClick={() => setConfirmDelete(true)}><Trash2 size={14} />删除这次阅读记录…</button>
          ) : (
            <div className="inline-confirm">
              <span>删除后，这次阅读的所有场次和笔记都会一起删除，无法恢复。</span>
              <div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDelete(false)} disabled={saving}>再想想</button>
                <button type="button" className="btn btn-danger btn-sm" onClick={remove} disabled={saving}>确认删除</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
