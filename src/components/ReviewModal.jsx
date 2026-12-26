import React, { useEffect, useState } from 'react';
import { BookMarked, PenLine, Sparkles } from 'lucide-react';
import { api } from '../api.js';
import { Modal, Spinner, BookCover, Field, Stars } from './ui.jsx';
import { STATUS_LABEL, todayStr } from '../utils.js';

/**
 * 写整本读后感与评分（直接写入 readings.review / rating，不制造虚假的 1 分钟场次）。
 * 支持固定某次阅读 reading，或传入 readingId 异步读取，或不传时让用户选择。
 */
export default function ReviewModal({ open, onClose, reading = null, readingId = null, defaultFinish = false, onSaved, toast }) {
  const fixed = Boolean(reading || readingId);
  const [list, setList] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [loadedReading, setLoadedReading] = useState(null);
  const [review, setReview] = useState('');
  const [rating, setRating] = useState(0);
  const [markFinished, setMarkFinished] = useState(false);
  const [finishedAt, setFinishedAt] = useState(todayStr());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setSaving(false);
    setReview(reading?.review || '');
    setRating(reading?.rating || 0);
    setMarkFinished(defaultFinish || (!reading && false));
    setFinishedAt(todayStr());
    setLoadedReading(null);
    if (reading) {
      setSelectedId(String(reading.id));
    } else if (readingId) {
      setLoadingList(true);
      api(`/readings/${readingId}`).then((res) => {
        setLoadedReading(res.item);
        setReview(res.item.review || '');
        setRating(res.item.rating || 0);
      }).catch((e) => setError(e.message)).finally(() => setLoadingList(false));
    } else {
      setSelectedId('');
      setLoadingList(true);
      api('/readings').then((res) => {
        const items = res.items || [];
        setList(items);
        const active = items.find((r) => r.status === 'reading') || items[0];
        if (active) {
          setSelectedId(String(active.id));
          setReview(active.review || '');
          setRating(active.rating || 0);
        }
      }).catch((e) => setError(e.message)).finally(() => setLoadingList(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reading?.id, readingId]);

  const current = reading || loadedReading || list.find((r) => String(r.id) === String(selectedId)) || null;

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!current) { setError('请选择一本书的阅读记录'); return; }
    setSaving(true);
    setError('');
    try {
      const body = { review: review.trim(), rating: rating || null };
      if (markFinished) { body.status = 'finished'; body.finished_at = finishedAt || todayStr(); }
      const res = await api(`/readings/${current.id}`, { method: 'PUT', body });
      toast?.(review.trim() ? '读后感已保存' : '读后感已清空', 'success');
      onSaved?.(res.item);
      onClose?.();
    } catch (err) {
      setError(err.message || '保存读后感失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title="整本读后感与评分"
      subtitle="读完一本书后的完整感受、总结或想对作者说的话（不占用阅读时长）"
      size="md"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
          <button type="submit" form="review-form" className="btn btn-primary" disabled={saving || !current}>
            {saving ? <Spinner size={16} /> : <BookMarked size={16} />}{saving ? '正在保存…' : '保存读后感'}
          </button>
        </>
      )}
    >
      {loadingList && !current ? (
        <div className="loading-block"><Spinner size={22} /><span>正在读取阅读记录…</span></div>
      ) : (
        <form id="review-form" className="stack-16" onSubmit={submit}>
          {!fixed && (
            <Field label="为哪次阅读写读后感" required>
              <select className="input select" value={selectedId} onChange={(e) => {
                setSelectedId(e.target.value);
                const found = list.find((r) => String(r.id) === e.target.value);
                setReview(found?.review || '');
                setRating(found?.rating || 0);
              }}>
                {list.map((r) => (
                  <option key={r.id} value={r.id}>{r.reader?.name} · 《{r.book?.title}》 · {STATUS_LABEL[r.status]}</option>
                ))}
              </select>
            </Field>
          )}
          {current && (
            <div className="mini-book-row soft-card">
              <BookCover book={current.book} className="mini-book-cover" />
              <div>
                <h4>《{current.book?.title}》</h4>
                <p>{current.reader?.name} · {STATUS_LABEL[current.status]} · 进度 {Math.round(current.progress || 0)}%</p>
              </div>
            </div>
          )}
          <Field label="整体评分">
            <div className="rating-pick align-center">
              <Stars value={rating} onChange={(v) => setRating(v || 0)} size={24} />
              <em>{rating ? `${rating} 星` : '点击星星评分（再点一次取消）'}</em>
            </div>
          </Field>
          <Field label="读后感 / 整本书总结" hint={`${review.length} 字`}>
            <textarea
              className="input textarea review-textarea"
              rows="8"
              placeholder="读完这本书，最打动你的是什么？它改变了你哪些看法？或想为孩子记下什么？"
              value={review}
              onChange={(e) => setReview(e.target.value)}
            />
          </Field>
          {current && current.status !== 'finished' && (
            <label className="finish-check">
              <input type="checkbox" checked={markFinished} onChange={(e) => setMarkFinished(e.target.checked)} />
              <span><strong>顺便标记为「已读完」</strong><em>勾选后这篇读后感会被记为读完后的总结。</em></span>
            </label>
          )}
          {markFinished && (
            <Field label="读完日期" className="max-200">
              <input type="date" className="input" value={finishedAt} max={todayStr()} onChange={(e) => setFinishedAt(e.target.value)} />
            </Field>
          )}
          <div className="form-note"><Sparkles size={13} /> 读后感会自动汇总到「阅读笔记 · 整本读后感」和「阅读历程」中。</div>
          {error && <div className="inline-alert error"><PenLine size={16} /><span>{error}</span></div>}
        </form>
      )}
    </Modal>
  );
}
