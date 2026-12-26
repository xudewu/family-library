import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookMarked, CalendarClock, CheckCircle2, Printer, Save, Sparkles, Trash2, Wand2, RotateCcw } from 'lucide-react';
import { api, qs, exportPdfFile } from '../api.js';
import { Avatar, BookCover, ConfirmModal, EmptyState, Field, LoadingBlock, Spinner, Tag } from '../components/ui.jsx';
import {
  addDays, todayStr, weekRange, monthRange, fmtDate, formatMinutes, formatHours, formatWordCount, formatMoney,
} from '../utils.js';

const PERIOD_LABEL = { weekly: '周复盘', monthly: '月度复盘', yearly: '年度复盘', custom: '阶段复盘' };

function presets() {
  const today = todayStr();
  const yearStart = `${today.slice(0, 4)}-01-01`;
  return [
    { key: 'thisWeek', label: '本周复盘', ...weekRange(0) },
    { key: 'lastWeek', label: '上周复盘', ...weekRange(-1) },
    { key: 'thisMonth', label: '本月复盘', ...monthRange(0) },
    { key: 'lastMonth', label: '上月复盘', ...monthRange(-1) },
    { key: 'year', label: '今年复盘', start: yearStart, end: today },
  ];
}

export default function ReviewPanel({ readers, dataVersion, toast }) {
  const ps = useMemo(presets, []);
  const [presetKey, setPresetKey] = useState('thisMonth');
  const [customRange, setCustomRange] = useState({ start: addDays(todayStr(), -29), end: todayStr() });
  const [readerId, setReaderId] = useState('');
  const [savedList, setSavedList] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [savedId, setSavedId] = useState(null);
  const [updatedAt, setUpdatedAt] = useState('');
  const [form, setForm] = useState({ summary: '', highlights: '', next_goal: '' });
  const [confirmClear, setConfirmClear] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const activePreset = ps.find((p) => p.key === presetKey);
  const startDate = activePreset ? activePreset.start : customRange.start;
  const endDate = activePreset ? activePreset.end : customRange.end;

  const loadSaved = useCallback(async () => {
    try {
      const r = await api('/reviews');
      setSavedList(r.items || []);
      return r.items || [];
    } catch { return []; }
  }, []);

  useEffect(() => { loadSaved(); }, [loadSaved, dataVersion]);

  // 区间或读者变化时拉统计数据 + 找已有复盘
  useEffect(() => {
    if (!startDate || !endDate || startDate > endDate) return undefined;
    let alive = true;
    setLoading(true);
    api(`/analytics${qs({ from: startDate, to: endDate, readerId: readerId || undefined })}`)
      .then(async (a) => {
        if (!alive) return;
        setAnalytics(a);
        const list = await loadSaved();
        if (!alive) return;
        const found = list.find((r) => r.start_date === startDate && r.end_date === endDate && String(r.reader_id || '') === String(readerId || ''));
        if (found) {
          setSavedId(found.id);
          setUpdatedAt(found.updated_at || '');
          setForm({ summary: found.summary || '', highlights: found.highlights || '', next_goal: found.next_goal || '' });
        } else {
          setSavedId(null);
          setUpdatedAt('');
          setForm({ summary: '', highlights: '', next_goal: '' });
        }
      })
      .catch((err) => { if (alive) toast?.(err.message || '复盘统计加载失败', 'error'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate, readerId, dataVersion]);

  const generateDraft = () => {
    if (!analytics) return;
    const m = analytics.metrics;
    const topBooks = (analytics.topBooks || []).filter((b) => b.minutes > 0 || b.reading_count > 0).slice(0, 5);
    const cats = (analytics.categories || []).slice(0, 3).map((c) => c.category).join('、');
    const tod = (analytics.timeOfDay || []).filter((t) => t.minutes > 0).sort((a, b) => b.minutes - a.minutes)[0];
    const days = analytics.range.days;

    const highlightLines = [
      `1. 投入与坚持：共阅读 ${formatMinutes(m.totalMinutes)}（${m.totalSessions} 次），${days} 天里活跃了 ${m.activeDays} 天（活跃率 ${m.activeRate}%），最长连续 ${m.longestStreak} 天` + (m.deltaPercent != null ? `，时长较上一周期${m.deltaPercent >= 0 ? '增长' : '减少'} ${Math.abs(m.deltaPercent)}%。` : '。'),
      `2. 读完与翻开：读完 ${m.finishedCount} 次，期间翻开 ${m.distinctBooks} 本不同的书` + (topBooks.length ? `，投入最多的书是${topBooks.slice(0, 3).map((b) => `《${b.title}》`).join('、')}。` : '。'),
    ];
    if (m.estimatedWords > 0 || m.pagesPerHour) {
      highlightLines.push(`3. 阅读量与速度：估算阅读约 ${formatWordCount(m.estimatedWords)} 字${m.finishedWords ? `，读完的书全书字数合计约 ${formatWordCount(m.finishedWords)}` : ''}${m.pagesPerHour ? `，平均阅读速度约 ${m.pagesPerHour} 页/小时（${m.wordsPerMinute} 字/分钟）` : ''}。`);
    }
    if (cats) highlightLines.push(`${highlightLines.length + 1}. 阅读偏好：时间主要花在「${cats}」上${tod ? `，最常在${tod.label}（${tod.range}）阅读` : ''}。`);
    if (m.togetherMinutes > 0) {
      highlightLines.push(`${highlightLines.length + 1}. 共读与陪伴：亲子共读 / 伴读共 ${formatMinutes(m.togetherMinutes)}（占阅读时长 ${m.togetherShare}%）。`);
    }
    if (m.reviewsCount > 0 || m.notesCount > 0) {
      highlightLines.push(`${highlightLines.length + 1}. 思考留痕：写下 ${m.notesCount} 条场次笔记${m.reviewsCount ? `，完成 ${m.reviewsCount} 篇整本读后感` : ''}。`);
    }

    const summaryDraft = m.totalMinutes > 0
      ? `这一周期整体阅读状态${m.activeRate >= 60 ? '比较规律' : m.activeRate >= 30 ? '尚可，但中间有断档' : '有些松散，翻书的日子不多'}。${topBooks[0] ? `花心思最多的是《${topBooks[0].title}》` : ''}${m.finishedCount > 0 ? `，顺利读完了 ${m.finishedCount} 次` : '，还没有完整读完一本'}。${
        (analytics.stalledReadings || []).length > 0 ? `有几本书翻开后停下了（如《${analytics.stalledReadings[0].book.title}》已 ${analytics.stalledReadings[0].days_idle} 天没读），下期要么续上，要么大方暂停。` : ''
      }`
      : '这一周期还没有录入阅读场次。先回看是忙碌错过了，还是有读但没记下来？从明天固定一个 15 分钟的小时段重新开始。';

    const nextGoalDraft = m.totalMinutes > 0
      ? `1. 时长节奏：下一周期累计阅读不少于 ${Math.max(120, Math.round((m.totalMinutes * 1.1) / 30) * 30)} 分钟，争取每周至少读 ${Math.min(6, Math.max(3, Math.ceil(m.activeDays / Math.max(1, days / 7))))} 天。\n2. 书目推进：优先收尾 ${topBooks[0] ? `《${topBooks[0].title}》` : '正在读的那本书'}${topBooks[1] ? `，同时推进《${topBooks[1].title}》` : ''}。\n3. 输出沉淀：每读完一本写一段简短的读后感。`
      : '1. 每天固定睡前 20 分钟纸质阅读，不追求速度；\n2. 从想读清单里只挑一本，读完或读满 7 天再换下一本。';

    setForm((f) => ({
      summary: f.summary ? f.summary : summaryDraft,
      highlights: f.highlights ? f.highlights : highlightLines.join('\n'),
      next_goal: f.next_goal ? f.next_goal : nextGoalDraft,
    }));
    toast?.(form.summary || form.highlights ? '草稿已生成；已为你保留原先写好的内容' : '复盘草稿已生成，请改成你自己的话', 'success');
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await api('/reviews', {
        method: 'POST',
        body: { start_date: startDate, end_date: endDate, reader_id: readerId ? Number(readerId) : null, summary: form.summary, highlights: form.highlights, next_goal: form.next_goal },
      });
      setSavedId(r.item.id);
      setUpdatedAt(r.item.updated_at);
      toast?.('复盘已保存', 'success');
      await loadSaved();
    } catch (err) { toast?.(err.message || '保存失败', 'error'); } finally { setSaving(false); }
  };

  const removeReview = async (item) => {
    try {
      await api(`/reviews/${item.id}`, { method: 'DELETE' });
      if (savedId === item.id) { setSavedId(null); setUpdatedAt(''); setForm({ summary: '', highlights: '', next_goal: '' }); }
      setDeleteTarget(null);
      setConfirmClear(false);
      toast?.('复盘已删除', 'success');
      await loadSaved();
    } catch (err) { toast?.(err.message, 'error'); }
  };

  const exportPdf = async () => {
    if (!window.familyShelf?.exportPdf) { window.print(); return; }
    setExporting(true);
    try {
      const res = await exportPdfFile({ defaultName: `阅读复盘-${startDate}-${endDate}.pdf`, landscape: false });
      if (res?.ok) toast?.(`复盘 PDF 已保存：${res.filePath}`, 'success');
    } catch (err) { toast?.(err.message || '导出失败', 'error'); } finally { setExporting(false); }
  };

  const readerName = readerId ? readers.find((r) => String(r.id) === String(readerId))?.name : '全家';

  return (
    <div className="review-panel-wrap">
      <div className="review-editor-controls no-print">
        <div className="range-controls">
          <div className="range-presets">
            {ps.map((p) => <button type="button" key={p.key} className={presetKey === p.key ? 'active' : ''} onClick={() => setPresetKey(p.key)}>{p.label}</button>)}
            <button type="button" className={presetKey === 'custom' ? 'active' : ''} onClick={() => setPresetKey('custom')}>自定义</button>
          </div>
          {presetKey === 'custom' && (
            <div className="custom-range">
              <input type="date" className="input input-sm" value={customRange.start} onChange={(e) => setCustomRange((r) => ({ ...r, start: e.target.value }))} />
              <span>至</span>
              <input type="date" className="input input-sm" value={customRange.end} onChange={(e) => setCustomRange((r) => ({ ...r, end: e.target.value }))} />
            </div>
          )}
        </div>
        <div className="reader-chips">
          <button type="button" className={!readerId ? 'active' : ''} onClick={() => setReaderId('')}>全家复盘</button>
          {readers.map((r) => (
            <button type="button" key={r.id} className={String(readerId) === String(r.id) ? 'active' : ''} onClick={() => setReaderId(String(r.id))}>
              <Avatar reader={r} size={22} />{r.name}
            </button>
          ))}
        </div>
      </div>

      {loading && !analytics ? <LoadingBlock text="正在整理这一周期的数据…" /> : (
        <div className="review-editor-layout">
          <section className="panel review-editor-card" id="review-print-area">
            <div className="review-editor-head">
              <div>
                <span className="eyebrow">PERIODIC REVIEW</span>
                <h2>{readerName} · {fmtDate(startDate, { withYear: false })} – {fmtDate(endDate)}</h2>
                <p>
                  {analytics && <>本期阅读 <strong>{formatMinutes(analytics.metrics.totalMinutes)}</strong> · 读完 <strong>{analytics.metrics.finishedCount}</strong> 次 · 活跃 <strong>{analytics.metrics.activeDays}/{analytics.metrics.days}</strong> 天</>}
                  {savedId && updatedAt && <span className="saved-mark"> · 已保存</span>}
                </p>
              </div>
              <div className="review-editor-btns no-print">
                <button type="button" className="btn btn-outline btn-sm" onClick={generateDraft}><Wand2 size={15} />一键生成复盘草稿</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={exportPdf} disabled={exporting}><Printer size={14} />导出 PDF</button>
              </div>
            </div>

            {analytics && (
              <div className="review-auto-strip">
                <div><span>阅读时长</span><strong>{formatHours(analytics.metrics.totalMinutes)}h</strong><em>{analytics.metrics.deltaPercent != null ? `较上期 ${analytics.metrics.deltaPercent >= 0 ? '+' : ''}${analytics.metrics.deltaPercent}%` : '上期暂无对比'}</em></div>
                <div><span>读完次数</span><strong>{analytics.metrics.finishedCount}</strong><em>翻开 {analytics.metrics.distinctBooks} 本</em></div>
                <div><span>估算字数</span><strong>{formatWordCount(analytics.metrics.estimatedWords) || '—'}</strong><em>{analytics.metrics.pagesPerHour ? `${analytics.metrics.pagesPerHour} 页/小时` : '补充字数可见'}</em></div>
                <div><span>亲子共读</span><strong>{formatMinutes(analytics.metrics.togetherMinutes)}</strong><em>占比 {analytics.metrics.togetherShare}%</em></div>
              </div>
            )}

            <div className="stack-16">
              <Field label="一、本期数据亮点与高光时刻" hint="点上方「一键生成复盘草稿」可自动汇总数据，再改成自己的话">
                <textarea className="input textarea" rows="12" value={form.highlights} onChange={(e) => setForm((f) => ({ ...f, highlights: e.target.value }))} placeholder="这段时间读得最投入的书、最有成就感的习惯坚持、和孩子共读时的惊喜瞬间……" />
              </Field>
              <Field label="二、整体复盘与反思">
                <textarea className="input textarea" rows="5" value={form.summary} onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))} placeholder="哪些天断读了？为什么？哪本书其实读不下去、想暂停或弃读？下个阶段想怎么调整？" />
              </Field>
              <Field label="三、下一期阅读目标与书单">
                <textarea className="input textarea" rows="4" value={form.next_goal} onChange={(e) => setForm((f) => ({ ...f, next_goal: e.target.value }))} placeholder="例如：下周至少读满 200 分钟；把《夏洛的网》收尾并写读后感；给小满安排 3 次睡前共读……" />
              </Field>
            </div>

            <div className="review-editor-foot no-print">
              <div>
                {savedId ? (
                  <>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmClear(true)}>删除这篇复盘</button>
                    <span className="muted-note">改完内容记得重新保存；保存会覆盖同一周期、同一读者的上一版。</span>
                  </>
                ) : <span className="muted-note">同一周期、同一位家人只会保留一篇复盘（重复保存自动更新），也可以在下方「历史复盘」回看。</span>}
              </div>
              <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
                {saving ? <Spinner size={16} /> : <Save size={16} />}{saving ? '保存中…' : (savedId ? '更新复盘' : '保存复盘')}
              </button>
            </div>
          </section>

          <aside className="review-side no-print">
            <section className="panel">
              <div className="card-head"><div><h3>这段时间读的书</h3><p>点击可进入书目补充进度</p></div></div>
              {!analytics || analytics.topBooks.length === 0 ? <p className="muted-note">本周期还没有书目记录。</p> : (
                <div className="review-book-mini-list">
                  {analytics.topBooks.slice(0, 6).map((b) => (
                    <div className="rbm-row" key={b.book_id}>
                      <BookCover book={{ title: b.title, authors: b.authors, cover_endpoint: `/api/books/${b.book_id}/cover` }} />
                      <div><strong>{b.title}</strong><em>{formatMinutes(b.minutes)} · 读 {b.reading_count} 次</em></div>
                    </div>
                  ))}
                </div>
              )}
              {analytics?.stalledReadings?.length > 0 && (
                <div className="stalled-mini-box">
                  <strong><RotateCcw size={13} />停下来很久的书</strong>
                  {analytics.stalledReadings.slice(0, 3).map((s) => (
                    <p key={s.reading_id}>《{s.book.title}》已 {s.days_idle} 天没读（{s.reader?.name}）</p>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      )}

      <section className="panel saved-reviews-panel no-print">
        <div className="card-head"><div><h3>历史复盘档案</h3><p>共 {savedList.length} 篇已保存复盘；点击「打开」可修改或导出</p></div></div>
        {savedList.length === 0 ? <EmptyState icon={BookMarked} title="还没有保存过复盘" text="先用上方按钮生成一份草稿，写下几句真实感受并保存。" compact /> : (
          <div className="saved-reviews-grid">
            {savedList.map((r) => (
              <article className="saved-review-item" key={r.id}>
                <div className="sri-top">
                  <Tag tone="clay">{PERIOD_LABEL[r.period_type] || '复盘'}</Tag>
                  <span>{r.reader ? r.reader.name : '全家'}</span>
                  <em>{r.start_date.slice(5)} ~ {r.end_date.slice(5)}</em>
                </div>
                <p className="sri-summary">{r.summary || r.highlights || '（未填写正文）'}</p>
                {r.next_goal && <p className="sri-goal"><strong>下期目标：</strong>{r.next_goal}</p>}
                <div className="sri-actions">
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => {
                    setCustomRange({ start: r.start_date, end: r.end_date });
                    setPresetKey('custom');
                    setReaderId(r.reader_id ? String(r.reader_id) : '');
                    setSavedId(r.id);
                    setUpdatedAt(r.updated_at);
                    setForm({ summary: r.summary || '', highlights: r.highlights || '', next_goal: r.next_goal || '' });
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}><CheckCircle2 size={14} />打开 / 编辑</button>
                  <button type="button" className="icon-btn tiny danger" onClick={() => setDeleteTarget(r)} aria-label="删除复盘"><Trash2 size={14} /></button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <ConfirmModal open={confirmClear} onClose={() => setConfirmClear(false)} onConfirm={() => savedList.find((x) => x.id === savedId) && removeReview(savedList.find((x) => x.id === savedId))} title="删除当前这篇复盘？" message="删除后不可恢复，但可以重新生成草稿再写。" confirmLabel="确认删除" danger />
      <ConfirmModal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} onConfirm={() => removeReview(deleteTarget)} title="删除这篇复盘？" message={deleteTarget ? `${deleteTarget.start_date} 至 ${deleteTarget.end_date} 的复盘将被删除。` : ''} confirmLabel="删除" danger />
    </div>
  );
}
