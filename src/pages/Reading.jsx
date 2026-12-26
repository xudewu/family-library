import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, Clock, NotebookPen, Plus, RotateCcw, Settings2, Library, Quote, CheckCircle2, PauseCircle, BookMarked, Timer } from 'lucide-react';
import { api } from '../api.js';
import { Avatar, BookCover, EmptyState, LoadingBlock, ProgressBar, StatusBadge, Stars } from '../components/ui.jsx';
import { ReadingSettingsModal } from '../components/ReadingModals.jsx';
import { triggerTimerStart } from '../components/FocusTimer.jsx';
import { fmtDate, formatMinutes, relativeDate, MODE_LABEL, todayStr } from '../utils.js';

const TABS = [
  { key: 'all', label: '全部' },
  { key: 'reading', label: '正在读' },
  { key: 'finished', label: '已读完' },
  { key: 'paused', label: '已暂停' },
  { key: 'abandoned', label: '弃读' },
];

export default function Reading({ readers, navigate, onLog, onReview, onStart, bump, toast, dataVersion, onAdd }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('all');
  const [readerId, setReaderId] = useState('');
  const [settingsReading, setSettingsReading] = useState(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api('/readings').then((res) => { if (alive) setItems(res.items || []); }).catch((err) => toast?.(err.message, 'error')).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [dataVersion]);

  const filtered = useMemo(() => items.filter((r) => (status === 'all' || r.status === status) && (!readerId || String(r.reader_id) === String(readerId))), [items, status, readerId]);
  const counts = useMemo(() => ({
    all: items.length,
    reading: items.filter((r) => r.status === 'reading').length,
    finished: items.filter((r) => r.status === 'finished').length,
    paused: items.filter((r) => r.status === 'paused').length,
    abandoned: items.filter((r) => r.status === 'abandoned').length,
  }), [items]);
  const activeMinutes = items.filter((r) => r.status !== 'abandoned').reduce((a, r) => a + r.total_minutes, 0);
  const notesCount = items.reduce((a, r) => a + r.notes_count, 0);
  const reviewCount = items.filter((r) => r.review?.trim()).length;
  const finishedThisYear = items.filter((r) => r.status === 'finished' && String(r.finished_at || '').startsWith(todayStr().slice(0, 4))).length;

  const markFinished = async (r) => {
    try {
      await api(`/readings/${r.id}`, { method: 'PUT', body: { status: 'finished' } });
      toast?.(`《${r.book.title}》已标记为读完，可以写整本读后感了`, 'success');
      bump?.();
    } catch (err) { toast?.(err.message || '操作失败', 'error'); }
  };

  const markPaused = async (r) => {
    try {
      await api(`/readings/${r.id}`, { method: 'PUT', body: { status: r.status === 'paused' ? 'reading' : 'paused' } });
      toast?.(r.status === 'paused' ? '已重新开始阅读' : '已暂停这次阅读（不再算作正在读）', 'success');
      bump?.();
    } catch (err) { toast?.(err.message || '操作失败', 'error'); }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">阅读足迹</span>
          <h1>阅读记录</h1>
          <p>每一次翻开书都算数：读了多少分钟、读到哪里、是否亲子共读、当时想到了什么。</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-outline" onClick={() => navigate('books')}><Library size={16} />去藏书挑一本</button>
          <button type="button" className="btn btn-primary" onClick={() => onLog({})}><Plus size={17} />记录一次阅读</button>
        </div>
      </header>

      <div className="reading-summary">
        <div><span className="rs-icon tone-clay"><BookOpen size={19} /></span><div><strong>{counts.reading}</strong><em>本正在读</em></div></div>
        <i />
        <div><span className="rs-icon tone-green"><Clock size={19} /></span><div><strong>{formatMinutes(activeMinutes)}</strong><em>有效阅读时长</em></div></div>
        <i />
        <div><span className="rs-icon tone-gold"><CheckCircle2 size={19} /></span><div><strong>{finishedThisYear}</strong><em>今年读完（次）</em></div></div>
        <i />
        <div><span className="rs-icon tone-blue"><NotebookPen size={19} /></span><div><strong>{notesCount + reviewCount}</strong><em>笔记与读后感</em></div></div>
      </div>

      <div className="filter-bar reading-filter">
        <div className="reader-chips">
          <button type="button" className={!readerId ? 'active' : ''} onClick={() => setReaderId('')}>全部家人</button>
          {readers.map((r) => (
            <button type="button" key={r.id} className={String(readerId) === String(r.id) ? 'active' : ''} onClick={() => setReaderId(String(r.id))}>
              <Avatar reader={r} size={22} />{r.name}
            </button>
          ))}
        </div>
        <div className="status-tabs">
          {TABS.map((t) => <button type="button" key={t.key} className={status === t.key ? 'active' : ''} onClick={() => setStatus(t.key)}>{t.label}<em>{counts[t.key]}</em></button>)}
        </div>
      </div>

      {loading && items.length === 0 ? <LoadingBlock text="正在整理阅读记录…" /> : filtered.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={items.length === 0 ? '还没有阅读记录' : '没有符合条件的记录'}
          text={items.length === 0 ? '到藏书里选一本书，为一位家人点击「开始阅读」；或者直接记录一次已经发生的阅读。' : '换一位家人或切换状态看看。'}
        >
          {items.length === 0 ? (
            <>
              <button type="button" className="btn btn-primary" onClick={() => navigate('books')}><Library size={16} />去挑一本书</button>
              <button type="button" className="btn btn-ghost" onClick={() => onLog({})}>记录一次阅读</button>
            </>
          ) : <button type="button" className="btn btn-outline" onClick={() => { setStatus('all'); setReaderId(''); }}>查看全部</button>}
        </EmptyState>
      ) : (
        <div className="reading-list-grid">
          {filtered.map((r) => {
            const active = r.status === 'reading' || r.status === 'paused';
            const lastMode = r.sessions?.[0]?.mode;
            return (
              <article className={`reading-list-card status-${r.status}`} key={r.id}>
                <div className="rlc-main">
                  <button type="button" className="rlc-cover" onClick={() => navigate('book', { id: r.book.id })}><BookCover book={r.book} /></button>
                  <div className="rlc-info">
                    <div className="rlc-title-row">
                      <button type="button" className="rlc-title" onClick={() => navigate('book', { id: r.book.id })}>{r.book.title}</button>
                      <StatusBadge status={r.status} />
                    </div>
                    <span className="rlc-author">{r.book.authors || '作者未知'}</span>
                    <div className="rlc-reader">
                      <Avatar reader={r.reader} size={24} />
                      <strong>{r.reader?.name}</strong>
                      <em>{r.reader?.relation || '家庭成员'}</em>
                      <span>·</span>
                      <span>{r.status === 'finished' ? `${fmtDate(r.started_at, { withYear: false })} – ${fmtDate(r.finished_at, { withYear: false })} 读完` : (r.status === 'abandoned' ? `弃读于 ${fmtDate(r.abandoned_at || r.started_at)}` : `开始于 ${fmtDate(r.started_at)}`)}</span>
                    </div>
                    <div className="rlc-progress">
                      <div><span>进度 <strong>{Math.round(r.progress)}%</strong>{r.book.pages ? ` · ${r.current_page}/${r.book.pages} 页` : ''}</span><em>{r.last_read ? `上次阅读 ${relativeDate(r.last_read)}` : '还没有场次'}</em></div>
                      <ProgressBar value={r.progress} color={r.reader?.color || 'var(--accent)'} />
                    </div>
                    <div className="rlc-stats">
                      <span><Clock size={13} />{r.total_minutes ? formatMinutes(r.total_minutes) : '0 分钟'}</span>
                      <span><BookOpen size={13} />{r.session_count} 次记录</span>
                      {r.notes_count > 0 && <span><NotebookPen size={13} />{r.notes_count} 条笔记</span>}
                      {lastMode && lastMode !== 'solo' && <span className="mode-mini-tag">{MODE_LABEL[lastMode]}</span>}
                      {r.rating ? <Stars value={r.rating} size={13} /> : null}
                    </div>
                  </div>
                </div>
                {(r.latest_note?.note || r.latest_note?.quote) && (
                  <div className="rlc-note">
                    <Quote size={14} />
                    <p>{r.latest_note.quote || r.latest_note.note}</p>
                  </div>
                )}
                {r.review && (
                  <div className="rlc-review">
                    <BookMarked size={14} />
                    <p>{r.review}</p>
                  </div>
                )}
                <div className="rlc-actions">
                  {active ? (
                    <>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => onLog({ reading: r })}><Plus size={14} />记录一次</button>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => triggerTimerStart(r)}><Timer size={14} />计时</button>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => markFinished(r)}><CheckCircle2 size={14} />读完</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => markPaused(r)}><PauseCircle size={14} />{r.status === 'paused' ? '继续读' : '暂停'}</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn btn-soft btn-sm" onClick={() => onStart({ id: r.book.id, title: r.book.title, authors: r.book.authors, cover_endpoint: r.book.cover_endpoint, pages: r.book.pages }, r.reader_id)}><RotateCcw size={14} />再读一次</button>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => onLog({ reading: r })}><NotebookPen size={14} />补记笔记</button>
                    </>
                  )}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onReview({ reading: r })}><BookMarked size={14} />{r.review ? '看/改读后感' : '写读后感'}</button>
                  <button type="button" className="icon-btn soft rlc-settings" onClick={() => setSettingsReading(r)} title="调整状态、评分或删除" aria-label="阅读设置"><Settings2 size={16} /></button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ReadingSettingsModal
        open={Boolean(settingsReading)}
        reading={settingsReading}
        onClose={() => setSettingsReading(null)}
        onSaved={() => bump?.()}
        onDeleted={() => bump?.()}
        toast={toast}
      />
    </div>
  );
}
