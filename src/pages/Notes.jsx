import React, { useEffect, useMemo, useState } from 'react';
import { NotebookPen, Plus, Quote, Search, Trash2, Pencil, Clock, BookOpen, X, BookMarked, Eraser, Star } from 'lucide-react';
import { api, qs } from '../api.js';
import { Avatar, BookCover, ConfirmModal, EmptyState, LoadingBlock, Modal, Stars } from '../components/ui.jsx';
import { fmtDate, relativeDate, MODE_LABEL } from '../utils.js';

const TYPE_TABS = [
  { key: 'all', label: '全部记录' },
  { key: 'note', label: '场次感想' },
  { key: 'quote', label: '摘抄金句' },
  { key: 'review', label: '整本读后感' },
];

function noteDateLabel(d) {
  if (!d) return '';
  const rel = relativeDate(d);
  return /^(今天|昨天|前天|\d+ 天[前后])$/.test(rel) ? `${rel} · ${fmtDate(d)}` : fmtDate(d);
}

export default function Notes({ readers, onLog, onReview, bump, toast, dataVersion, navigate }) {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [readerId, setReaderId] = useState('');
  const [type, setType] = useState('all');
  const [query, setQuery] = useState('');
  const [toDelete, setToDelete] = useState(null); // session note 删除选择弹窗
  const [deleteMode, setDeleteMode] = useState('text'); // text | session
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api(`/notes${qs({ type: type === 'note' ? 'session' : type, limit: 500 })}`)
      .then((res) => {
        if (!alive) return;
        const list = (res.items || []).filter((n) => type !== 'note' || n.note?.trim());
        setItems(list);
        setTotal(list.length);
      })
      .catch((err) => toast?.(err.message, 'error'))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [dataVersion, type, toast]);

  const filtered = useMemo(() => items.filter((n) => {
    if (readerId && String(n.reader_id) !== String(readerId)) return false;
    const q = query.trim().toLowerCase();
    if (q && !`${n.note} ${n.quote} ${n.book?.title} ${n.reader?.name}`.toLowerCase().includes(q)) return false;
    return true;
  }), [items, readerId, query]);

  const remove = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      if (toDelete.kind === 'review') {
        await api(`/readings/${toDelete.reading_id}`, { method: 'PUT', body: { review: '' } });
        toast?.('这篇读后感已移除（阅读时长与评分不受影响）', 'success');
      } else if (deleteMode === 'text') {
        await api(`/sessions/${toDelete.id}`, { method: 'PUT', body: { note: '', quote: '' } });
        toast?.('笔记文字已清空，这次阅读的时长和页数已保留', 'success');
      } else {
        await api(`/sessions/${toDelete.id}`, { method: 'DELETE' });
        toast?.('这条场次及其笔记已删除', 'success');
      }
      setToDelete(null);
      bump?.();
    } catch (err) { toast?.(err.message || '删除失败', 'error'); } finally { setDeleting(false); }
  };

  const editNote = (n) => {
    if (n.kind === 'review') {
      onReview?.({ readingId: n.reading_id });
      return;
    }
    onLog({
      session: n,
      reading: {
        id: n.reading_id, book: n.book, reader: n.reader, current_page: n.to_page ?? 0, progress: n.progress ?? 0, status: 'reading',
      },
    });
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">阅读留痕</span>
          <h1>阅读笔记</h1>
          <p>每次翻书的想法、摘抄的句子，以及读完一本书后的完整读后感，都在这里。</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-outline" onClick={() => onReview?.({})}><BookMarked size={16} />写整本读后感</button>
          <button type="button" className="btn btn-primary" onClick={() => onLog({})}><Plus size={17} />写场次笔记</button>
        </div>
      </header>

      <div className="filter-bar notes-filter">
        <div className="filter-search">
          <Search size={17} />
          <input placeholder="搜索笔记、摘抄、读后感、书名或读者…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="clear-input" onClick={() => setQuery('')} aria-label="清空"><X size={15} /></button>}
        </div>
        <div className="status-tabs">
          {TYPE_TABS.map((t) => <button type="button" key={t.key} className={type === t.key ? 'active' : ''} onClick={() => setType(t.key)}>{t.label}</button>)}
        </div>
        <div className="reader-chips">
          <button type="button" className={!readerId ? 'active' : ''} onClick={() => setReaderId('')}>全部家人</button>
          {readers.map((r) => (
            <button type="button" key={r.id} className={String(readerId) === String(r.id) ? 'active' : ''} onClick={() => setReaderId(String(r.id))}>
              <Avatar reader={r} size={22} />{r.name}
            </button>
          ))}
        </div>
      </div>

      {loading && items.length === 0 ? <LoadingBlock text="正在翻阅笔记…" /> : filtered.length === 0 ? (
        <EmptyState
          icon={NotebookPen}
          title={total === 0 ? '这里还没有内容' : '没有找到符合条件的笔记'}
          text={total === 0 ? '记录阅读时写下感想或摘抄，或者读完一本书后写下一篇完整的读后感。' : '换个关键词、类型或读者筛选试试。'}
        >
          {total === 0 ? (
            <>
              <button type="button" className="btn btn-primary" onClick={() => onReview?.({})}><BookMarked size={16} />写整本读后感</button>
              <button type="button" className="btn btn-outline" onClick={() => onLog({})}>写场次笔记</button>
            </>
          ) : <button type="button" className="btn btn-outline" onClick={() => { setQuery(''); setReaderId(''); setType('all'); }}>清除筛选</button>}
        </EmptyState>
      ) : (
        <>
          <p className="result-line">共 {filtered.length} 条记录</p>
          <div className="notes-grid">
            {filtered.map((n) => (
              <article className={`note-card ${n.kind === 'review' ? 'review-note-card' : ''}`} key={n.uid || `${n.kind}-${n.id}`}>
                <div className="note-card-top">
                  <div className="note-reader">
                    <Avatar reader={n.reader} size={34} />
                    <div>
                      <strong>{n.reader?.name}{n.kind === 'review' && <span className="review-tag"><BookMarked size={11} />整本读后感</span>}</strong>
                      <span>{noteDateLabel(n.date)}</span>
                    </div>
                  </div>
                  <div className="note-tools">
                    <button type="button" className="icon-btn tiny" title={n.kind === 'review' ? '编辑读后感' : '编辑这条笔记'} onClick={() => editNote(n)}><Pencil size={14} /></button>
                    <button type="button" className="icon-btn tiny danger" title="移除笔记" onClick={() => { setToDelete(n); setDeleteMode('text'); }}><Trash2 size={14} /></button>
                  </div>
                </div>
                {n.kind === 'review' && n.rating > 0 && <div className="note-review-stars"><Stars value={n.rating} size={15} /></div>}
                {n.quote && (
                  <blockquote className="note-quote">
                    <Quote size={18} />
                    <p>{n.quote}</p>
                  </blockquote>
                )}
                {n.note && (
                  <p className={`note-text ${n.quote ? '' : 'no-quote'} ${n.kind === 'review' ? 'review-long' : ''}`}>
                    {n.quote && <span className="note-label">感想</span>}{n.note}
                  </p>
                )}
                <div className="note-card-foot">
                  <button type="button" className="note-book" onClick={() => n.book && navigate('book', { id: n.book.id })}>
                    <BookCover book={n.book} className="note-book-cover" />
                    <span><strong>《{n.book?.title}》</strong><em>{n.book?.authors || '作者未知'}</em></span>
                  </button>
                  <div className="note-meta">
                    {n.kind === 'review' ? (
                      <span>{n.status === 'finished' || Number(n.progress) >= 100 ? '读完全书 · 读后感' : Number(n.progress) > 0 ? `读至 ${Math.round(n.progress)}% 时的感想` : '读后感'}</span>
                    ) : (
                      <>
                        <span><Clock size={13} />{n.minutes} 分钟</span>
                        {n.pages_read > 0 && <span><BookOpen size={13} />{n.pages_read} 页</span>}
                        {n.mode && n.mode !== 'solo' && <span className="mode-mini-tag">{MODE_LABEL[n.mode]}</span>}
                      </>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      {toDelete?.kind === 'review' ? (
        <ConfirmModal
          open
          onClose={() => setToDelete(null)}
          onConfirm={remove}
          title="移除这篇整本读后感？"
          message={`将清空《${toDelete.book?.title}》这篇读后感文字，不会影响阅读时长、页数与星级评分。`}
          confirmLabel="移除读后感"
          danger
          busy={deleting}
        />
      ) : (
        <Modal
          open={Boolean(toDelete)}
          onClose={() => setToDelete(null)}
          title="如何处理这条场次笔记？"
          subtitle={toDelete ? `${fmtDate(toDelete.date)} · ${toDelete.minutes} 分钟阅读记录` : ''}
          size="sm"
          footer={(
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setToDelete(null)} disabled={deleting}>取消</button>
              <button type="button" className="btn btn-danger" onClick={remove} disabled={deleting}>{deleting ? '处理中…' : deleteMode === 'text' ? '清空笔记文字' : '删除整个场次'}</button>
            </>
          )}
        >
          <div className="stack-12">
            <label className={`radio-card ${deleteMode === 'text' ? 'active' : ''}`}>
              <input type="radio" name="delMode" checked={deleteMode === 'text'} onChange={() => setDeleteMode('text')} />
              <div><strong><Eraser size={14} />仅清空笔记文字（推荐）</strong><p>保留这次阅读的 {toDelete?.minutes || 0} 分钟时长与页数统计，只删掉感想{toDelete?.quote ? '和摘抄' : ''}。</p></div>
            </label>
            <label className={`radio-card ${deleteMode === 'session' ? 'active' : ''}`}>
              <input type="radio" name="delMode" checked={deleteMode === 'session'} onChange={() => setDeleteMode('session')} />
              <div><strong><Trash2 size={14} />连同这次阅读场次一起删除</strong><p>适用于这次记录本身记错了的情况；删除后累计阅读时长会减少。</p></div>
            </label>
          </div>
        </Modal>
      )}
    </div>
  );
}
