import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft, BookOpen, CalendarDays, ChevronDown, ChevronUp, Clock, ExternalLink, Pencil, Plus, RefreshCw, Settings2, Star, Trash2, NotebookPen, Quote, Library, Users, AlertCircle, RotateCcw, ShoppingBag, ListPlus, BookMarked, Timer, Heart,
} from 'lucide-react';
import { api } from '../api.js';
import { Avatar, BookCover, ConfirmModal, EmptyState, LoadingBlock, ProgressBar, SectionHead, Spinner, StatusBadge, Stars, Tag } from '../components/ui.jsx';
import BookFormModal from '../components/BookFormModal.jsx';
import { ReadingSettingsModal } from '../components/ReadingModals.jsx';
import ReviewModal from '../components/ReviewModal.jsx';
import { triggerTimerStart } from '../components/FocusTimer.jsx';
import {
  fmtDate, formatHours, formatMinutes, formatWordCount, formatMoney, formatDiscount,
  relativeDate, sourceLabel, STATUS_LABEL, SHELF_STATE_LABEL, OWNERSHIP_LABEL, MODE_LABEL, todayStr,
} from '../utils.js';

function daySpan(a, b) {
  if (!a || !b) return null;
  const d1 = new Date(`${a}T00:00:00`);
  const d2 = new Date(`${b}T00:00:00`);
  return Math.max(1, Math.round((d2 - d1) / 86400000) + 1);
}

export default function BookDetail({ bookId, readers, navigate, bump, toast, dataVersion, onStart, onLog, defaultReaderId = null }) {
  const [book, setBook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [settingsReading, setSettingsReading] = useState(null);
  const [expanded, setExpanded] = useState({});
  const [sessionToDelete, setSessionToDelete] = useState(null);
  const [deletingSession, setDeletingSession] = useState(false);
  const [ratingBusy, setRatingBusy] = useState(null);
  const [reviewTarget, setReviewTarget] = useState(null); // { reading } 或 { readingId }
  const [actionBusy, setActionBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api(`/books/${bookId}`);
      setBook(res.item);
      setError('');
    } catch (err) {
      setError(err.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [bookId]);

  useEffect(() => { load(); }, [load, dataVersion]);

  const refreshMeta = async () => {
    if (!book?.isbn) { toast?.('这本书没有 ISBN，无法在线补全', 'info'); return; }
    setRefreshing(true);
    try {
      const res = await api(`/books/${book.id}/refresh-metadata`, { method: 'POST' });
      const okNames = (res.providers || []).filter((p) => p.status === 'ok').map((p) => ({ douban: '豆瓣读书', neodb: 'NeoDB', openlibrary: 'Open Library', google: 'Google Books' }[p.id] || p.id));
      toast?.(`元数据已更新${okNames.length ? `（来源：${okNames.join('、')}）` : ''}`, 'success');
      bump?.();
    } catch (err) {
      toast?.(err.message || '更新元数据失败', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const removeBook = async () => {
    setDeleting(true);
    try {
      await api(`/books/${book.id}`, { method: 'DELETE' });
      toast?.(`《${book.title}》已从书架移除`, 'success');
      bump?.();
      navigate('books');
    } catch (err) {
      toast?.(err.message || '删除失败', 'error');
      setDeleting(false);
    }
  };

  const quickRate = async (reading, rating) => {
    setRatingBusy(reading.id);
    try {
      await api(`/readings/${reading.id}`, { method: 'PUT', body: { rating } });
      toast?.(rating ? `已为这次阅读评 ${rating} 星` : '已清除评分', 'success');
      bump?.();
    } catch (err) {
      toast?.(err.message || '评分失败', 'error');
    } finally {
      setRatingBusy(null);
    }
  };

  const markFinished = async (reading) => {
    try {
      await api(`/readings/${reading.id}`, { method: 'PUT', body: { status: 'finished' } });
      toast?.(`《${book.title}》已标记为读完`, 'success');
      bump?.();
    } catch (err) {
      toast?.(err.message || '操作失败', 'error');
    }
  };

  const removeSession = async () => {
    if (!sessionToDelete) return;
    setDeletingSession(true);
    try {
      await api(`/sessions/${sessionToDelete.id}`, { method: 'DELETE' });
      toast?.('这次阅读场次已删除', 'success');
      setSessionToDelete(null);
      bump?.();
    } catch (err) {
      toast?.(err.message || '删除失败', 'error');
    } finally {
      setDeletingSession(false);
    }
  };

  const addToQueue = async () => {
    setActionBusy(true);
    try {
      await api('/plans', { method: 'POST', body: { kind: 'queue', book_id: book.id, reader_id: defaultReaderId || null, priority: 2 } });
      toast?.(`已把《${book.title}》加入待读队列`, 'success');
      bump?.();
    } catch (err) { toast?.(err.message || '加入待读队列失败', 'error'); } finally { setActionBusy(false); }
  };

  const toggleWishlist = async () => {
    setActionBusy(true);
    const next = book.shelf_state === 'wishlist' ? 'shelf' : 'wishlist';
    try {
      await api(`/books/${book.id}`, { method: 'PUT', body: { shelf_state: next } });
      toast?.(next === 'wishlist' ? '已移入想读清单（不计入在架藏书）' : '已移回在架藏书', 'success');
      await load();
      bump?.();
    } catch (err) { toast?.(err.message || '操作失败', 'error'); } finally { setActionBusy(false); }
  };

  if (loading && !book) return <div className="page"><LoadingBlock text="正在翻开这本书…" /></div>;
  if (error && !book) {
    return (
      <div className="page">
        <button type="button" className="back-link" onClick={() => navigate('books')}><ArrowLeft size={16} />返回藏书</button>
        <EmptyState icon={AlertCircle} title="没有找到这本书" text={error}>
          <button type="button" className="btn btn-primary" onClick={() => navigate('books')}>回到藏书</button>
        </EmptyState>
      </div>
    );
  }
  if (!book) return null;

  const readings = book.readings || [];
  const uniqueReaders = book.readers || [];
  const extraTags = Array.isArray(book.extra?.tags) ? book.extra.tags.filter((t) => !book.tags.includes(t)) : [];
  const authorPeriod = [book.author_era, book.author_birth ? `生 ${book.author_birth}` : '', book.author_death ? `卒 ${book.author_death}` : ''].filter(Boolean).join(' · ');
  const metaItems = [
    ['出版社', book.publisher || '—'],
    ['出版日期', book.published_date || '—'],
    ['页数', book.pages ? `${book.pages} 页` : '—'],
    ['字数', formatWordCount(book.word_count) || '—'],
    ['定价', book.list_price != null ? formatMoney(book.list_price, book.currency) : (book.price || '—')],
    ['装帧', book.binding || '—'],
    ['原著名', book.orig_title || '—'],
    ['作者国家 / 地区', book.author_country || '—'],
    ['作者年代', authorPeriod || '—'],
    ['丛书', book.series || '—'],
    ['系列序号', book.series_no || '—'],
    ['语言', book.language || '—'],
    ['风格 / 体裁', book.genre || '—'],
    ['适读年龄', book.age_min != null || book.age_max != null ? `${book.age_min ?? '不限'} – ${book.age_max ?? '不限'} 岁` : '未标注'],
    ['ISBN', book.isbn_formatted || '—'],
    ['馆藏位置', book.location || '未设置'],
    ['信息来源', sourceLabel(book.source)],
    ['外部评分', book.external_rating ? `${book.external_rating}${book.external_rating > 5 ? ' / 10' : ' / 5'}${book.external_rating_count ? ` · ${book.external_rating_count} 人` : ''}` : '—'],
    ['加入时间', fmtDate(String(book.created_at || '').slice(0, 10))],
  ];

  return (
    <div className="page book-detail-page">
      <div className="detail-topbar">
        <button type="button" className="back-link" onClick={() => navigate('books')}><ArrowLeft size={17} />返回藏书</button>
        <div className="detail-top-actions">
          {book.isbn && <button type="button" className="btn btn-ghost btn-sm" onClick={refreshMeta} disabled={refreshing}>{refreshing ? <Spinner size={15} /> : <RefreshCw size={15} />}{refreshing ? '正在更新…' : '更新元数据'}</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditOpen(true)}><Pencil size={15} />编辑图书</button>
          <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => setDeleteOpen(true)}><Trash2 size={15} />删除</button>
        </div>
      </div>

      <section className="detail-hero">
        <div className="detail-cover-col">
          <BookCover book={book} className="detail-cover" />
        </div>
        <div className="detail-main">
          <div className="detail-badges">
            <span className="mini-tag strong">{book.category || '未分类'}</span>
            {book.genre && <span className="mini-tag soft">{book.genre}</span>}
            {(book.custom_categories || []).map((c) => <span key={c.id} className="mini-tag" style={{ borderColor: c.color, color: c.color }}>{c.name}</span>)}
            <StatusBadge status={book.status} />
            <Tag tone="muted">{sourceLabel(book.source)}</Tag>
            {book.shelf_state && book.shelf_state !== 'shelf' && <Tag tone="gold">{SHELF_STATE_LABEL[book.shelf_state] || book.shelf_state}</Tag>}
            {book.ownership && book.ownership !== 'owned' && <Tag tone="muted">{OWNERSHIP_LABEL[book.ownership] || book.ownership}</Tag>}
            {book.copy_count > 1 && <Tag tone="muted">×{book.copy_count} 册</Tag>}
            {book.reading_count > 0 && <Tag tone="clay">读过 {book.reading_count} 次</Tag>}
          </div>
          <h1>{book.title}</h1>
          {book.subtitle && <p className="detail-subtitle">{book.subtitle}</p>}
          <div className="detail-people">
            <div><span>作者</span><strong>{book.authors || '未知'}</strong></div>
            {book.translators && <div><span>译者</span><strong>{book.translators}</strong></div>}
          </div>
          <div className="detail-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onStart(book, defaultReaderId)}><BookOpen size={18} />开始阅读</button>
            <button type="button" className="btn btn-outline btn-lg" onClick={() => onLog({ reading: (book.readings || []).find((r) => r.status === 'reading' && (!defaultReaderId || r.reader_id === defaultReaderId)) || (book.readings || []).find((r) => r.status === 'reading') || null })}>
              <Plus size={17} />记录一次阅读
            </button>
            <button type="button" className="btn btn-ghost" onClick={addToQueue} disabled={actionBusy}><ListPlus size={16} />加入待读队列</button>
            <button type="button" className="btn btn-ghost" onClick={toggleWishlist} disabled={actionBusy}>
              <Heart size={15} />{book.shelf_state === 'wishlist' ? '移回在架藏书' : '移入想读清单'}
            </button>
            {book.source_url && book.source !== 'demo' && (
              <a className="btn btn-ghost" href={book.source_url} target="_blank" rel="noreferrer"><ExternalLink size={15} />查看来源</a>
            )}
          </div>
          <p className={`detail-desc ${book.description ? '' : 'muted'}`}>{book.description || '这本书还没有内容简介。可以点击「编辑图书」补充，或「更新元数据」再查一次。'}</p>
          {Object.keys(book.custom_fields || {}).length > 0 && (
            <div className="detail-custom-fields">
              {Object.entries(book.custom_fields).map(([k, v]) => <span key={k} className="tag-chip soft">{k}：{v}</span>)}
            </div>
          )}
          {book.notes && <p className="detail-private-note"><strong>私人备注</strong>{book.notes}</p>}
          {(book.tags.length > 0 || extraTags.length > 0) && (
            <div className="detail-tags">
              {book.tags.map((t) => <span key={t} className="tag-chip"># {t}</span>)}
              {extraTags.slice(0, 6).map((t) => <span key={t} className="tag-chip soft">{t}</span>)}
            </div>
          )}
        </div>
      </section>

      <section className="detail-grid">
        <div className="panel detail-info-card">
          <SectionHead title="书目信息" subtitle="出版社、出版日期、页数等完整记录" />
          <dl className="meta-grid">
            {metaItems.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
        </div>
        <div className="panel detail-overview-card">
          <SectionHead title="阅读概览" subtitle="这本书在家庭里的阅读足迹" />
          <div className="overview-numbers">
            <div><strong>{book.reading_count}</strong><span>次阅读</span></div>
            <div><strong>{book.finished_count}</strong><span>次读完</span></div>
            <div><strong>{formatHours(book.total_minutes)}</strong><span>小时 · 累计时长</span></div>
          </div>
          <div className="overview-readers">
            <span className="overview-label">读过的家人</span>
            {uniqueReaders.length ? (
              <div className="overview-reader-list">
                {uniqueReaders.map((r) => <span key={r.id}><Avatar reader={r} size={28} />{r.name}</span>)}
              </div>
            ) : <p className="muted-note">还没有人读过这本书，成为第一个吧。</p>}
          </div>
          {book.last_read && <p className="overview-last"><Clock size={14} />最近一次阅读：{relativeDate(book.last_read)}（{fmtDate(book.last_read)}）</p>}
        </div>
      </section>

      <section className="panel acquisition-panel">
        <SectionHead
          title={<span className="inline-title-icon"><ShoppingBag size={17} />购置与收藏档案</span>}
          subtitle="买于何时、从哪里买、花了多少钱；也是盘点家庭购书开销与未读库存的基础"
        />
        <div className="acq-grid">
          <div className="acq-item highlight"><span>实付金额</span><strong>{book.purchase_price != null ? formatMoney(book.purchase_price, book.currency) : '未记录'}</strong><em>{book.purchase_discount ? `约 ${formatDiscount(book.purchase_discount)}` : (book.purchase_price != null ? '对比定价可算折扣' : '')}</em></div>
          <div className="acq-item"><span>定价 / 码洋</span><strong>{book.list_price != null ? formatMoney(book.list_price, book.currency) : '未记录'}</strong><em>{book.currency || 'CNY'}</em></div>
          <div className="acq-item"><span>购买日期</span><strong>{book.purchase_date || '未记录'}</strong><em>{book.purchase_channel || '渠道未填写'}</em></div>
          <div className="acq-item"><span>购买渠道</span><strong>{book.purchase_channel || '—'}</strong><em>{OWNERSHIP_LABEL[book.ownership] || '自购收藏'}</em></div>
          <div className="acq-item"><span>适读年龄</span><strong>{book.age_min != null || book.age_max != null ? `${book.age_min ?? '不限'} – ${book.age_max ?? '不限'} 岁` : '未标注'}</strong><em>书架位置：{book.location || '未设置'}</em></div>
        </div>
      </section>

      <section className="detail-readings">
        <SectionHead
          title="阅读记录"
          subtitle={readings.length ? `共 ${readings.length} 次阅读，其中 ${book.finished_count} 次读完；每次重读都单独计数` : '还没有阅读记录'}
          action={<button type="button" className="btn btn-outline btn-sm" onClick={() => onStart(book, defaultReaderId)}><Plus size={15} />开始新一轮阅读</button>}
        />
        {readings.length === 0 ? (
          <EmptyState icon={BookOpen} title="还没有人读过这本书" text="选一位家人，从今天开始记录这本书的阅读旅程。" >
            <button type="button" className="btn btn-primary" onClick={() => onStart(book, defaultReaderId)}><BookOpen size={16} />开始第一次阅读</button>
          </EmptyState>
        ) : (
          <div className="reading-cards">
            {readings.map((r) => {
              const open = expanded[r.id];
              const sessions = r.sessions || [];
              const shown = open ? sessions : sessions.slice(0, 2);
              const span = daySpan(r.started_at, r.finished_at);
              return (
                <article className={`reading-card status-${r.status}`} key={r.id}>
                  <div className="rc-head">
                    <div className="rc-reader">
                      <Avatar reader={r.reader} size={40} />
                      <div>
                        <strong>{r.reader?.name}<StatusBadge status={r.status} /></strong>
                        <span>
                          {r.status === 'finished' && r.finished_at
                            ? `${fmtDate(r.started_at)} – ${fmtDate(r.finished_at)}${span ? ` · 历时 ${span} 天` : ''}`
                            : `开始于 ${fmtDate(r.started_at)}${r.last_read ? ` · 上次阅读 ${relativeDate(r.last_read)}` : ''}`}
                        </span>
                      </div>
                    </div>
                    <div className="rc-actions">
                      {r.status === 'finished' ? (
                        <button type="button" className="btn btn-soft btn-sm" onClick={() => onStart(book, r.reader_id)}><RotateCcw size={14} />再读一次</button>
                      ) : (
                        <>
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => onLog({ reading: r })}><Plus size={14} />记录一次</button>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => triggerTimerStart(r)} title="用计时器边读边计时"><Timer size={14} />计时</button>
                          {r.status !== 'abandoned' && <button type="button" className="btn btn-outline btn-sm" onClick={() => markFinished(r)}>标记读完</button>}
                        </>
                      )}
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReviewTarget(r)}><BookMarked size={14} />读后感</button>
                      <button type="button" className="icon-btn soft" onClick={() => setSettingsReading(r)} aria-label="阅读设置" title="调整状态、评分或删除"><Settings2 size={16} /></button>
                    </div>
                  </div>

                  <div className="rc-progress">
                    <div className="rc-progress-top">
                      <span>阅读进度 <strong>{Math.round(r.progress)}%</strong>{book.pages ? ` · ${r.current_page || 0} / ${book.pages} 页` : ''}</span>
                      <span className="rc-stats">
                        <em><Clock size={13} />{formatMinutes(r.total_minutes)}</em>
                        <em><BookOpen size={13} />{r.session_count} 次记录</em>
                        {r.notes_count > 0 && <em><NotebookPen size={13} />{r.notes_count} 条笔记</em>}
                      </span>
                    </div>
                    <ProgressBar value={r.progress} color={r.reader?.color || 'var(--accent)'} />
                  </div>

                  <div className="rc-rating-row">
                    <span>我的评分</span>
                    <Stars value={r.rating || 0} onChange={(v) => quickRate(r, v)} size={18} className={ratingBusy === r.id ? 'busy' : ''} />
                    <em>{r.rating ? `${r.rating} 星` : '点击星星评分，仅自己可见'}</em>
                  </div>

                  {r.review ? (
                    <div className="rc-review">
                      <div className="rc-review-head"><BookMarked size={13} /><strong>读后感</strong><button type="button" className="link-btn tiny-link" onClick={() => setReviewTarget(r)}>修改</button></div>
                      <p>{r.review}</p>
                    </div>
                  ) : null}

                  {sessions.length === 0 ? (
                    <div className="rc-empty-sessions">这次阅读还没有具体场次记录。点击「记录一次」，写下读了多少分钟、读到哪里和此刻的感想。</div>
                  ) : (
                    <div className="session-timeline">
                      {shown.map((s) => (
                        <div className="session-item" key={s.id}>
                          <div className="session-date">
                            <strong>{s.date.slice(8)}</strong>
                            <span>{Number(s.date.slice(5, 7))} 月</span>
                          </div>
                          <div className="session-body">
                            <div className="session-meta">
                              <span><Clock size={13} />{s.minutes} 分钟{s.start_time ? ` · ${s.start_time}` : ''}</span>
                              {s.pages_read > 0 && <span>{s.pages_read} 页</span>}
                              {s.mode && s.mode !== 'solo' && <span className="mode-mini-tag">{MODE_LABEL[s.mode] || s.mode}{s.partner ? ` · 与${s.partner.name}` : ''}</span>}
                              {s.progress != null && <span>读至 {Math.round(s.progress)}%</span>}
                              <span className="session-date-full">{fmtDate(s.date)}</span>
                              <span className="session-tools">
                                <button type="button" className="icon-btn tiny" title="编辑这次记录" onClick={() => onLog({ reading: r, session: s })}><Pencil size={13} /></button>
                                <button type="button" className="icon-btn tiny danger" title="删除这次记录" onClick={() => setSessionToDelete({ ...s, reading: r })}><Trash2 size={13} /></button>
                              </span>
                            </div>
                            {s.quote && <blockquote className="session-quote"><Quote size={14} /><span>{s.quote}</span></blockquote>}
                            {s.note && <p className="session-note">{s.note}</p>}
                          </div>
                        </div>
                      ))}
                      {sessions.length > 2 && (
                        <button type="button" className="expand-sessions" onClick={() => setExpanded((e) => ({ ...e, [r.id]: !open }))}>
                          {open ? <>收起<ChevronUp size={15} /></> : <>展开全部 {sessions.length} 次记录<ChevronDown size={15} /></>}
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <BookFormModal open={editOpen} onClose={() => setEditOpen(false)} editBook={book} onSaved={() => bump?.()} toast={toast} />

      <ReviewModal
        open={Boolean(reviewTarget)}
        reading={reviewTarget}
        onClose={() => setReviewTarget(null)}
        onSaved={() => bump?.()}
        toast={toast}
      />

      <ReadingSettingsModal
        open={Boolean(settingsReading)}
        reading={settingsReading}
        onClose={() => setSettingsReading(null)}
        onSaved={() => bump?.()}
        onDeleted={() => bump?.()}
        toast={toast}
      />

      <ConfirmModal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={removeBook}
        title={`删除《${book.title}》？`}
        message={`这本书以及它的 ${book.reading_count} 次阅读记录、${book.session_count} 次阅读场次和所有笔记都会被一并删除。删除前系统会自动留存一份保护快照，可在「设置 → 及时自动备份」中找回。`}
        confirmLabel="删除这本书"
        danger
        busy={deleting}
      />

      <ConfirmModal
        open={Boolean(sessionToDelete)}
        onClose={() => setSessionToDelete(null)}
        onConfirm={removeSession}
        title="删除这次阅读场次？"
        message={sessionToDelete ? `${fmtDate(sessionToDelete.date)} 的 ${sessionToDelete.minutes} 分钟阅读记录${sessionToDelete.note || sessionToDelete.quote ? '（包含感想或摘抄）' : ''}将被删除。` : ''}
        confirmLabel="删除场次"
        danger
        busy={deletingSession}
      />
    </div>
  );
}
