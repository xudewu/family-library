import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus, CalendarClock, ListOrdered, Target, Clock, AlertTriangle, CheckCircle2, Pencil, Trash2, Play, ArrowUp, ArrowDown, BookOpen, Sparkles, Pause, ChevronRight,
} from 'lucide-react';
import { api } from '../api.js';
import { Avatar, BookCover, ConfirmModal, EmptyState, LoadingBlock, Modal, ProgressBar, Spinner, Tag } from '../components/ui.jsx';
import { todayStr, addDays, fmtDate, PACE_LABEL, formatMinutes } from '../utils.js';

const PACE_TONE = {
  overdue: 'danger', behind: 'warn', upcoming: 'muted', on_track: 'ok', queue: 'muted',
  steady: 'muted', done: 'ok', paused: 'muted', cancelled: 'muted',
};

function paceClass(p) {
  return { overdue: 'pace-overdue', behind: 'pace-behind', on_track: 'pace-ok', done: 'pace-ok', upcoming: 'pace-wait', queue: 'pace-wait' }[p] || 'pace-wait';
}

export default function Plans({ readers, navigate, onStart, onLog, bump, toast, dataVersion, initialReaderId = '' }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('plan');
  const [readerFilter, setReaderFilter] = useState(initialReaderId ? String(initialReaderId) : '');

  useEffect(() => { if (initialReaderId) setReaderFilter(String(initialReaderId)); }, [initialReaderId]);
  const [modal, setModal] = useState(null); // { item?, defaultKind }
  const [toDelete, setToDelete] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api('/plans');
      setItems(res.items || []);
    } catch (err) { toast?.(err.message || '加载计划失败', 'error'); } finally { setLoading(false); }
  }, [toast]);

  useEffect(() => { load(); }, [load, dataVersion]);

  const filteredByReader = useMemo(
    () => items.filter((p) => !readerFilter || String(p.reader_id || '') === String(readerFilter)),
    [items, readerFilter]
  );

  const activePlans = items.filter((p) => p.kind === 'plan' && p.status === 'active' && p.pace !== 'done');
  const overdueCount = activePlans.filter((p) => p.pace === 'overdue').length;
  const behindCount = activePlans.filter((p) => p.pace === 'behind').length;
  const queueCount = items.filter((p) => p.kind === 'queue' && p.status === 'active').length;
  const activeGoals = items.filter((p) => p.kind === 'goal' && p.status === 'active' && p.pace !== 'done');
  const avgGoal = activeGoals.length ? Math.round(activeGoals.reduce((a, g) => a + g.progress_percent, 0) / activeGoals.length) : 0;

  const shown = filteredByReader.filter((p) => {
    if (tab === 'done') return p.status === 'done' || p.status === 'cancelled' || (p.kind === 'plan' && p.pace === 'done') || (p.kind === 'goal' && p.achieved);
    if (p.status === 'done' || p.status === 'cancelled') return false;
    if (tab === 'plan') return p.kind === 'plan' && p.pace !== 'done';
    return p.kind === tab;
  });

  const queueOrdered = tab === 'queue' ? [...shown].sort((a, b) => a.priority - b.priority || a.id - b.id) : shown;

  const quickUpdate = async (item, body, msg) => {
    try {
      await api(`/plans/${item.id}`, { method: 'PUT', body });
      if (msg) toast?.(msg, 'success');
      load();
      bump?.();
    } catch (err) { toast?.(err.message, 'error'); }
  };

  const moveQueue = async (item, dir) => {
    const sorted = queueOrdered.filter((q) => q.status === 'active');
    const idx = sorted.findIndex((q) => q.id === item.id);
    const other = sorted[idx + dir];
    if (!other) return;
    await quickUpdate(item, { priority: other.priority });
    await api(`/plans/${other.id}`, { method: 'PUT', body: { priority: item.priority } });
    load();
    bump?.();
  };

  const remove = async () => {
    if (!toDelete) return;
    setBusy(true);
    try {
      await api(`/plans/${toDelete.id}`, { method: 'DELETE' });
      toast?.('已删除', 'success');
      setToDelete(null);
      load();
      bump?.();
    } catch (err) { toast?.(err.message, 'error'); } finally { setBusy(false); }
  };

  return (
    <div className="page plans-page">
      <header className="page-head">
        <div>
          <span className="eyebrow">接下来读什么</span>
          <h1>读书计划与书单</h1>
          <p>把想读的书排进队列，给重点书定个读完期限，为自己或孩子设每周、每月的阅读目标。</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-outline" onClick={() => setModal({ defaultKind: 'queue' })}><ListOrdered size={16} />加入待读队列</button>
          <button type="button" className="btn btn-primary" onClick={() => setModal({ defaultKind: tab === 'queue' ? 'queue' : tab === 'goal' ? 'goal' : 'plan' })}><Plus size={17} />新建计划</button>
        </div>
      </header>

      <div className="plan-summary-strip">
        <div><span className="stat-icon tone-clay"><CalendarClock size={19} /></span><div><strong>{activePlans.length}</strong><em>进行中限期计划</em></div></div>
        <div className={overdueCount > 0 ? 'is-danger' : ''}><span className="stat-icon tone-gold"><AlertTriangle size={19} /></span><div><strong>{overdueCount}{behindCount ? ` +${behindCount}` : ''}</strong><em>逾期 / 落后计划</em></div></div>
        <div><span className="stat-icon tone-green"><ListOrdered size={19} /></span><div><strong>{queueCount}</strong><em>待读排队书目</em></div></div>
        <div><span className="stat-icon tone-blue"><Target size={19} /></span><div><strong>{avgGoal}<small>%</small></strong><em>周期目标平均达成</em></div></div>
      </div>

      <div className="filter-bar reading-filter">
        <div className="status-tabs plan-tabs">
          <button type="button" className={tab === 'plan' ? 'active' : ''} onClick={() => setTab('plan')}>限期计划<em>{items.filter((p) => p.kind === 'plan' && p.status === 'active' && p.pace !== 'done').length}</em></button>
          <button type="button" className={tab === 'queue' ? 'active' : ''} onClick={() => setTab('queue')}>待读队列<em>{queueCount}</em></button>
          <button type="button" className={tab === 'goal' ? 'active' : ''} onClick={() => setTab('goal')}>周期目标<em>{activeGoals.length}</em></button>
          <button type="button" className={tab === 'done' ? 'active' : ''} onClick={() => setTab('done')}>已完成与归档</button>
        </div>
        <div className="reader-chips">
          <button type="button" className={!readerFilter ? 'active' : ''} onClick={() => setReaderFilter('')}>全部家人</button>
          {readers.map((r) => (
            <button type="button" key={r.id} className={String(readerFilter) === String(r.id) ? 'active' : ''} onClick={() => setReaderFilter(String(r.id))}>
              <Avatar reader={r} size={22} />{r.name}
            </button>
          ))}
        </div>
      </div>

      {loading && items.length === 0 ? <LoadingBlock text="正在整理读书计划…" /> : shown.length === 0 ? (
        <EmptyState
          icon={tab === 'queue' ? ListOrdered : tab === 'goal' ? Target : CalendarClock}
          title={tab === 'done' ? '还没有已完成的计划' : tab === 'queue' ? '待读队列是空的' : tab === 'goal' ? '还没有进行中的周期目标' : '还没有进行中的读书计划'}
          text={tab === 'queue' ? '把想读但还没排上日程的书放进队列，按优先级一本本读下去。' : '给一本书或一段阅读时光定下小目标，每天读几页就有方向了。'}
        >
          {tab !== 'done' && (
            <button type="button" className="btn btn-primary" onClick={() => setModal({ defaultKind: tab === 'queue' ? 'queue' : tab === 'goal' ? 'goal' : 'plan' })}>
              <Plus size={16} />{tab === 'queue' ? '添加第一本待读书' : tab === 'goal' ? '设一个阅读目标' : '制定第一个读书计划'}
            </button>
          )}
        </EmptyState>
      ) : tab === 'goal' || (tab === 'done' && shown.some((p) => p.kind === 'goal')) ? (
        <div className="goal-grid">
          {queueOrdered.map((g) => <GoalCard key={g.id} goal={g} onEdit={() => setModal({ item: g })} onDelete={() => setToDelete(g)} onUpdate={quickUpdate} />)}
        </div>
      ) : (
        <div className="plan-list">
          {queueOrdered.map((p, idx) => (
            <article className={`plan-card panel pace-border-${p.pace}`} key={p.id}>
              <div className="plan-book-side">
                {p.book ? (
                  <button type="button" className="plan-cover-btn" onClick={() => navigate('book', { id: p.book.id })}><BookCover book={{ ...p.book, cover_endpoint: p.book.cover_endpoint }} /></button>
                ) : (
                  <div className="plan-goal-icon"><Target size={26} /></div>
                )}
                {p.kind === 'queue' && <span className={`queue-rank ${idx < 3 ? 'top' : ''}`}>#{idx + 1}</span>}
              </div>
              <div className="plan-body">
                <div className="plan-title-row">
                  <div>
                    {p.book
                      ? <button type="button" className="plan-book-title" onClick={() => navigate('book', { id: p.book.id })}>{p.title || p.book.title}<ChevronRight size={15} /></button>
                      : <strong className="plan-book-title">{p.title}</strong>}
                    <div className="plan-sub-line">
                      {p.reader ? <span className="plan-reader-chip"><Avatar reader={p.reader} size={20} />{p.reader.name}</span> : <span className="muted">全家共读 / 不限读者</span>}
                      <span>优先级：{p.priority === 1 ? '优先读' : p.priority === 3 ? '有空再读' : '普通'}</span>
                      {p.start_date && <span>{fmtDate(p.start_date, { withYear: false })} – {fmtDate(p.end_date, { withYear: false })}</span>}
                    </div>
                  </div>
                  <div className="plan-tags">
                    <span className={`pace-badge ${paceClass(p.pace)}`}>{PACE_LABEL[p.pace] || p.pace}</span>
                    {p.pace === 'overdue' && <Tag tone="clay">逾期 {p.overdue_days} 天</Tag>}
                  </div>
                </div>

                {p.kind === 'queue' ? (
                  <div className="queue-info-row">
                    <p>{p.progress_percent > 0 ? `已经翻开过，当前进度 ${p.progress_percent}%${p.book?.pages ? `（${p.pages_done}/${p.book.pages} 页）` : ''}` : '还没开始读，排在书单里等一个合适的时间。'}</p>
                    {p.progress_percent > 0 && <ProgressBar value={p.progress_percent} thin />}
                  </div>
                ) : (
                  <div className="plan-progress-block">
                    <div className="plan-progress-top">
                      <span>计划完成度 <strong>{p.progress_percent}%</strong>{p.target_pages ? ` · 窗口内已读 ${p.pages_done} / ${p.target_pages} 页` : ''}</span>
                      <span className="muted">时间进度 {p.expected_percent ?? 0}% · 窗口内阅读 {formatMinutes(p.minutes_in_plan)}</span>
                    </div>
                    <div className="plan-dual-bar">
                      <ProgressBar value={p.progress_percent} color={p.pace === 'overdue' ? 'var(--danger)' : p.pace === 'behind' ? 'var(--gold)' : 'var(--sage)'} />
                      {p.expected_percent != null && <i className="expected-tick" style={{ left: `${Math.min(100, p.expected_percent)}%` }} title={`按时间应完成 ${p.expected_percent}%`} />}
                    </div>
                    <div className="plan-hint-row">
                      {p.pace === 'overdue' && <span className="warn-text">已超过截止日期 {p.overdue_days} 天，可以调整期限或标记完成</span>}
                      {p.daily_pages_needed > 0 && p.pace !== 'overdue' && p.pace !== 'upcoming' && <span>想在截止前读完，接下来每天约读 <strong>{p.daily_pages_needed}</strong> 页</span>}
                      {p.pace === 'upcoming' && <span>计划 {fmtDate(p.start_date, { withYear: false })} 开始</span>}
                      {p.note && <span className="muted">备注：{p.note}</span>}
                    </div>
                  </div>
                )}
              </div>
              <div className="plan-actions-col">
                {p.kind === 'queue' && p.status === 'active' && (
                  <div className="queue-move-btns">
                    <button type="button" className="icon-btn soft tiny" onClick={() => moveQueue(p, -1)} title="往前排" aria-label="往前排"><ArrowUp size={14} /></button>
                    <button type="button" className="icon-btn soft tiny" onClick={() => moveQueue(p, 1)} title="往后排" aria-label="往后排"><ArrowDown size={14} /></button>
                  </div>
                )}
                {p.status !== 'done' && p.status !== 'cancelled' && (
                  <>
                    {p.book && (p.reading_id || p.reading_status ? (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => onLog({ readingId: p.reading_id })}><BookOpen size={14} />记录进度</button>
                    ) : (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => onStart({ ...p.book, id: p.book.id }, p.reader_id)}><Play size={13} />开始读</button>
                    ))}
                    {p.kind === 'queue' && (
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => setModal({ item: { ...p, kind: 'plan', start_date: todayStr(), end_date: addDays(todayStr(), 14) } })}>
                        <CalendarClock size={14} />转成限期计划
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => quickUpdate(p, { status: 'done' }, '已标记完成')}><CheckCircle2 size={14} />完成</button>
                    {p.status === 'active' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => quickUpdate(p, { status: 'paused' }, '已暂停计划')}><Pause size={13} />暂停</button>}
                  </>
                )}
                {(p.status === 'paused') && <button type="button" className="btn btn-soft btn-sm" onClick={() => quickUpdate(p, { status: 'active' }, '已恢复计划')}><Play size={13} />恢复计划</button>}
                <div className="plan-foot-icons">
                  <button type="button" className="icon-btn soft" onClick={() => setModal({ item: p })} title="编辑计划" aria-label="编辑计划"><Pencil size={15} /></button>
                  <button type="button" className="icon-btn soft danger" onClick={() => setToDelete(p)} title="删除计划" aria-label="删除计划"><Trash2 size={15} /></button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {modal && (
        <PlanEditModal
          key={`${modal.item?.id || 'new'}-${modal.defaultKind || modal.item?.kind}`}
          initial={modal.item || null}
          defaultKind={modal.defaultKind || modal.item?.kind || 'plan'}
          readers={readers}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); load(); bump?.(); }}
          toast={toast}
        />
      )}

      <ConfirmModal
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        onConfirm={remove}
        title="删除这条计划 / 队列项？"
        message={toDelete ? `只删除「${toDelete.title}」这条计划安排，不会影响这本书已有的阅读记录与笔记。` : ''}
        confirmLabel="确认删除"
        danger
        busy={busy}
      />
    </div>
  );
}

function GoalCard({ goal: g, onEdit, onDelete, onUpdate }) {
  return (
    <article className="panel goal-card">
      <div className="goal-card-top">
        <span className={`pace-badge ${paceClass(g.pace)}`}>{PACE_LABEL[g.pace] || g.pace}</span>
        <div className="goal-card-icons">
          <button type="button" className="icon-btn tiny" onClick={onEdit} aria-label="编辑目标"><Pencil size={14} /></button>
          <button type="button" className="icon-btn tiny danger" onClick={onDelete} aria-label="删除目标"><Trash2 size={14} /></button>
        </div>
      </div>
      <h3>{g.title}</h3>
      <div className="plan-sub-line">
        {g.reader ? <span className="plan-reader-chip"><Avatar reader={g.reader} size={20} />{g.reader.name}</span> : <span>全家目标</span>}
        <span>{fmtDate(g.start_date, { withYear: false })} – {fmtDate(g.end_date, { withYear: false })}</span>
      </div>
      <div className="goal-sub-list">
        {g.sub_goals.map((s) => (
          <div className="goal-sub-row" key={s.key}>
            <div className="goal-sub-top"><span>{s.label}</span><span><strong>{s.current}</strong> / {s.target} {s.unit}</span></div>
            <ProgressBar value={s.percent} thin color={s.current >= s.target ? 'var(--sage)' : 'var(--accent)'} />
          </div>
        ))}
      </div>
      <div className="goal-foot">
        <span>综合达成 <strong>{g.progress_percent}%</strong></span>
        {g.achieved || g.pace === 'done' ? (
          <span className="ok-text"><Sparkles size={14} />目标已达成</span>
        ) : (
          <button type="button" className="link-btn" onClick={() => onUpdate(g, { status: 'done' }, '已标记目标完成')}>标记完成</button>
        )}
      </div>
    </article>
  );
}

function PlanEditModal({ initial, defaultKind, readers, onClose, onSaved, toast }) {
  const isEdit = Boolean(initial);
  const converting = isEdit && initial.kind === 'queue' && defaultKind === 'plan' && !initial._converted;
  const base = initial && !converting ? initial : { ...(initial || {}), kind: defaultKind };
  const [kind, setKind] = useState(converting ? 'plan' : (base.kind || 'plan'));
  const [books, setBooks] = useState([]);
  const [bookQuery, setBookQuery] = useState('');
  const [bookId, setBookId] = useState(base.book_id ? String(base.book_id) : '');
  const [readerId, setReaderId] = useState(base.reader_id ? String(base.reader_id) : '');
  const [title, setTitle] = useState(base.title && (kind === 'goal' || !base.book || base.title !== base.book?.title) ? base.title : '');
  const [startDate, setStartDate] = useState(converting ? todayStr() : (base.start_date || todayStr()));
  const [endDate, setEndDate] = useState(converting ? addDays(todayStr(), 21) : (base.end_date || addDays(todayStr(), 21)));
  const [targetPages, setTargetPages] = useState(base.target_pages ? String(base.target_pages) : '');
  const [targetMinutes, setTargetMinutes] = useState(String(base.target_minutes || 300));
  const [targetBooks, setTargetBooks] = useState(String(base.target_books || 2));
  const [targetDays, setTargetDays] = useState(String(base.target_days || 20));
  const [priority, setPriority] = useState(String(base.priority || 2));
  const [note, setNote] = useState(base.note || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/books?shelfState=owned').then((r) => {
      setBooks(r.items || []);
      if (!bookId && kind !== 'goal' && r.items?.[0]) setBookId(String(r.items[0].id));
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isEdit) {
      setTargetMinutes(String(kind === 'goal' ? 300 : 0));
    }
  }, [kind, isEdit]);

  const matchedBooks = useMemo(() => {
    const q = bookQuery.trim().toLowerCase();
    if (!q) return books.slice(0, 60);
    return books.filter((b) => `${b.title} ${b.authors} ${b.isbn || ''}`.toLowerCase().includes(q)).slice(0, 60);
  }, [books, bookQuery]);

  const submit = async (e) => {
    e?.preventDefault?.();
    if (kind !== 'goal' && !bookId) { setError('请选择一本书'); return; }
    setSaving(true);
    setError('');
    const body = {
      kind,
      title: title.trim(),
      book_id: kind === 'goal' ? null : Number(bookId),
      reader_id: readerId ? Number(readerId) : null,
      start_date: kind === 'queue' ? '' : startDate,
      end_date: kind === 'queue' ? '' : endDate,
      target_pages: targetPages ? Number(targetPages) : null,
      target_minutes: kind === 'goal' ? Number(targetMinutes) || 0 : 0,
      target_books: kind === 'goal' ? Number(targetBooks) || 0 : 0,
      target_days: kind === 'goal' ? Number(targetDays) || 0 : 0,
      priority: Number(priority) || 2,
      note: note.trim(),
    };
    try {
      if (converting) {
        // 待读队列转为限期计划：新建计划并移除原队列项
        await api('/plans', { method: 'POST', body });
        await api(`/plans/${initial.id}`, { method: 'DELETE' });
      } else if (isEdit) {
        await api(`/plans/${initial.id}`, { method: 'PUT', body });
      } else {
        await api('/plans', { method: 'POST', body });
      }
      toast?.(isEdit ? '已保存' : '已加入计划', 'success');
      onSaved?.();
    } catch (err) {
      setError(err.message || '保存失败');
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={saving ? undefined : onClose}
      title={converting ? '把队列书目转成限期计划' : isEdit ? '编辑读书计划' : '新建读书计划 / 书单'}
      subtitle="明确期限与页数目标，或设定一段时间里的阅读节奏目标"
      size="md"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
          <button type="submit" form="plan-edit-form" className="btn btn-primary" disabled={saving}>{saving ? <Spinner size={15} /> : null}{saving ? '保存中…' : '保存'}</button>
        </>
      )}
    >
      <form id="plan-edit-form" className="stack-16" onSubmit={submit}>
        {!isEdit && (
          <Field label="类型">
            <div className="segmented wrap-seg">
              <button type="button" className={kind === 'plan' ? 'active' : ''} onClick={() => setKind('plan')}>限期读书计划</button>
              <button type="button" className={kind === 'queue' ? 'active' : ''} onClick={() => setKind('queue')}>待读队列</button>
              <button type="button" className={kind === 'goal' ? 'active' : ''} onClick={() => setKind('goal')}>周期阅读目标</button>
            </div>
          </Field>
        )}

        {kind !== 'goal' && (
          <Field label="选择书籍" required>
            <input className="input" placeholder="输入书名或作者筛选…" value={bookQuery} onChange={(e) => setBookQuery(e.target.value)} style={{ marginBottom: 6 }} />
            <select className="input select" value={bookId} onChange={(e) => setBookId(e.target.value)} size={Math.min(5, Math.max(1, matchedBooks.length))} style={{ height: 'auto', minHeight: 38 }}>
              {matchedBooks.map((b) => <option key={b.id} value={b.id}>{b.title} · {b.authors || '佚名'}{b.pages ? `（${b.pages}页）` : ''}</option>)}
            </select>
          </Field>
        )}

        <div className="form-grid two">
          <Field label={kind === 'goal' ? '目标名称' : '备注标题'} hint="可留空">
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'goal' ? '例如：小禾 12 月阅读冲刺' : '留空则使用书名'} />
          </Field>
          <Field label="执行人" hint={kind === 'goal' ? '留空为全家目标' : '可留空'}>
            <select className="input select" value={readerId} onChange={(e) => setReaderId(e.target.value)}>
              <option value="">{kind === 'goal' ? '全家（合计所有家人阅读）' : '不限定读者'}</option>
              {readers.map((r) => <option key={r.id} value={r.id}>{r.name}{r.relation ? ` · ${r.relation}` : ''}</option>)}
            </select>
          </Field>
        </div>

        {kind !== 'queue' && (
          <div className="form-grid two">
            <Field label="开始日期" required><input type="date" className="input" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
            <Field label="结束 / 截止日期" required><input type="date" className="input" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
          </div>
        )}

        {kind === 'plan' && (
          <Field label="计划阅读页数" hint="留空则自动按剩余未读部分计算">
            <div className="input-suffix"><input type="number" className="input" min="1" value={targetPages} onChange={(e) => setTargetPages(e.target.value)} placeholder="自动计算剩余页数" /><span>页</span></div>
          </Field>
        )}

        {kind === 'queue' && (
          <Field label="排队优先级">
            <select className="input select" value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="1">优先读（排在前面）</option><option value="2">普通</option><option value="3">有空再读</option>
            </select>
          </Field>
        )}

        {kind === 'goal' && (
          <div className="form-grid three goal-target-grid">
            <Field label="累计时长目标" hint="分钟"><input type="number" className="input" min="0" value={targetMinutes} onChange={(e) => setTargetMinutes(e.target.value)} /></Field>
            <Field label="读完本数目标" hint="次"><input type="number" className="input" min="0" value={targetBooks} onChange={(e) => setTargetBooks(e.target.value)} /></Field>
            <Field label="阅读天数目标" hint="天"><input type="number" className="input" min="0" value={targetDays} onChange={(e) => setTargetDays(e.target.value)} /></Field>
          </div>
        )}
        {kind === 'goal' && <p className="form-note">三项可只设一项或任意组合，但至少有一项大于 0；三项都设为 0 无法保存。</p>}

        <Field label="备注" hint="选填"><textarea className="input textarea" rows="2" value={note} onChange={(e) => setNote(e.target.value)} placeholder="为什么想读、每天安排在什么时间……" /></Field>
        {error && <div className="inline-alert error"><AlertTriangle size={16} /><span>{error}</span></div>}
      </form>
    </Modal>
  );
}

function Field({ label, hint, required, children, className = '' }) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">{label}{required && <i>*</i>}{hint && <em>{hint}</em>}</span>
      {children}
    </label>
  );
}
