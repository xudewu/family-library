import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award, BookMarked, Clock, Printer, Plus, Quote, Sprout, Users, Trash2, Flame, RotateCcw, Sparkles, Heart, Star, BookOpen,
} from 'lucide-react';
import { api, exportPdfFile } from '../api.js';
import { Avatar, BookCover, ConfirmModal, EmptyState, Field, LoadingBlock, Modal, Spinner, Stars } from '../components/ui.jsx';
import { fmtDate, formatHours, formatMinutes, formatWordCount, currentYear, todayStr, MILESTONE_CATEGORY_LABEL } from '../utils.js';

const AUTO_CAT_LABEL = { ...MILESTONE_CATEGORY_LABEL, note: '笔记与表达', volume: '积累与厚度', repeat: '反复重读', habit: '坚持习惯' };

export default function Journey({ readers, initialReaderId = null, navigate, bump, toast, dataVersion }) {
  const [readerId, setReaderId] = useState(initialReaderId ? String(initialReaderId) : (readers[0] ? String(readers[0].id) : ''));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msFilter, setMsFilter] = useState('all');
  const [msModal, setMsModal] = useState(false);
  const [msToDelete, setMsToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (initialReaderId) setReaderId(String(initialReaderId));
    else if (!readerId && readers[0]) setReaderId(String(readers[0].id));
  }, [initialReaderId, readers, readerId]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api(`/journey${readerId ? `?readerId=${readerId}` : ''}`);
      setData(res);
    } catch (err) { toast?.(err.message || '加载阅读历程失败', 'error'); } finally { setLoading(false); }
  }, [readerId, toast]);

  useEffect(() => { load(); }, [load, dataVersion]);

  const selectedReader = readers.find((r) => String(r.id) === String(readerId)) || null;

  const exportPdf = async () => {
    const name = selectedReader ? `${selectedReader.name}的阅读成长历程` : '全家的阅读历程';
    if (!window.familyShelf?.exportPdf) { window.print(); return; }
    setExporting(true);
    try {
      const res = await exportPdfFile({ defaultName: `${name}.pdf`, landscape: false });
      if (res?.ok) toast?.(`PDF 已保存：${res.filePath}`, 'success');
      else if (!res?.canceled) toast?.(res?.error || '导出失败', 'error');
    } catch (err) { toast?.(err.message || '导出失败', 'error'); } finally { setExporting(false); }
  };

  const removeMilestone = async () => {
    if (!msToDelete) return;
    setDeleting(true);
    try {
      await api(`/milestones/${msToDelete.milestone_id || msToDelete.id}`, { method: 'DELETE' });
      toast?.('这条手记已删除', 'success');
      setMsToDelete(null);
      load();
      bump?.();
    } catch (err) { toast?.(err.message, 'error'); } finally { setDeleting(false); }
  };

  const summary = data?.summary || {};
  const yearly = data?.yearly || [];
  const timeline = (data?.timeline || []).filter((t) => msFilter === 'all' || (msFilter === 'manual' ? t.source === 'manual' : t.source === 'auto'));

  // 自主阅读成长洞察
  const soloTrend = useMemo(() => {
    const withModes = yearly.filter((y) => y.minutes > 0 && (y.solo_minutes > 0 || y.together_minutes > 0)).sort((a, b) => a.year - b.year);
    if (withModes.length < 2) return null;
    const first = withModes[0];
    const last = withModes[withModes.length - 1];
    const diff = last.modeShares.solo - first.modeShares.solo;
    if (Math.abs(diff) < 3) return `从 ${first.year} 年到 ${last.year} 年，自主阅读占比保持在 ${last.modeShares.solo}% 左右，共读与自读相辅相成。`;
    return diff > 0
      ? `自主阅读占比从 ${first.year} 年的 ${first.modeShares.solo}% 提升到 ${last.year} 年的 ${last.modeShares.solo}%（+${diff}%），正在一步步走向独立阅读。`
      : `共读陪伴占比有所提升：${last.year} 年亲子共读占比达 ${last.modeShares.together}%，温暖的陪伴也是阅读习惯的地基。`;
  }, [yearly]);

  const modeTotal = (summary.mode_minutes?.solo || 0) + (summary.mode_minutes?.together || 0) + (summary.mode_minutes?.audio || 0);

  return (
    <div className="page journey-page">
      <header className="page-head no-print">
        <div>
          <span className="eyebrow">时间看得见</span>
          <h1>阅读历程与成长档案</h1>
          <p>一个人的阅读史就是他的精神成长史。看见重读、字数、从共读到自主的每一步跨越。</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-outline" onClick={() => setMsModal(true)}><Plus size={16} />记一笔成长里程碑</button>
          <button type="button" className="btn btn-primary" onClick={exportPdf} disabled={exporting || !data}>
            {exporting ? <Spinner size={16} /> : <Printer size={16} />}{exporting ? '正在导出…' : '导出成长档案 PDF'}
          </button>
        </div>
      </header>

      <div className="reader-chips journey-reader-bar no-print">
        <button type="button" className={!readerId ? 'active' : ''} onClick={() => setReaderId('')}><Users size={15} />全家历程</button>
        {readers.map((r) => (
          <button type="button" key={r.id} className={String(readerId) === String(r.id) ? 'active' : ''} onClick={() => setReaderId(String(r.id))}>
            <Avatar reader={r} size={24} />{r.name}
          </button>
        ))}
      </div>

      {loading && !data ? <LoadingBlock text="正在回望一路走来的阅读足迹…" /> : !data ? <EmptyState title="暂无历程数据" /> : (
        <div className="journey-report">
          <section className="journey-hero">
            <div className="jh-left">
              {selectedReader ? <Avatar reader={selectedReader} size={58} showRing /> : <div className="jh-family-icon"><BookOpen size={28} /></div>}
              <div>
                <span className="eyebrow">READING JOURNEY</span>
                <h2>{selectedReader ? `${selectedReader.name}的阅读成长档案` : '我们一家人的阅读历程'}</h2>
                <p>
                  {selectedReader?.birth_year ? `${selectedReader.birth_year} 年出生 · 今年 ${currentYear() - selectedReader.birth_year} 岁${selectedReader.relation ? ` · ${selectedReader.relation}` : ''} · ` : (selectedReader?.relation ? `${selectedReader.relation} · ` : '')}
                  {summary.first_date ? `自 ${fmtDate(summary.first_date)} 第一次记录，已走过 ${summary.days} 天` : '从第一次翻开书开始记录'}
                </p>
              </div>
            </div>
            {summary.longest_book && (
              <div className="jh-badge-card"><Award size={20} /><div><em>啃过的最厚一本书</em><strong>《{summary.longest_book.title}》</strong><span>{summary.longest_book.pages} 页</span></div></div>
            )}
          </section>

          <section className="journey-kpis">
            <div className="kpi-card"><span className="kpi-label">读完次数 / 不同本数</span><strong>{summary.finished_count || 0}<small> 次</small></strong><span className="kpi-sub">读完 {summary.distinct_finished_books || 0} 本不同的书 · 翻开过 {summary.distinct_touched_books || 0} 本</span></div>
            <div className="kpi-card"><span className="kpi-label">累计阅读时长</span><strong>{formatHours(summary.total_minutes)}<small> 小时</small></strong><span className="kpi-sub">活跃 {summary.active_days || 0} 天 · 最长连续 {summary.longest_streak || 0} 天</span></div>
            <div className="kpi-card"><span className="kpi-label">累计估算阅读量</span><strong className="num-word">{formatWordCount(summary.estimated_words) || '待补字数'}</strong><span className="kpi-sub">合计约 {summary.total_pages || 0} 页 · 均评 {summary.avg_rating ? `${summary.avg_rating} 星` : '—'}</span></div>
            <div className="kpi-card"><span className="kpi-label">重读与沉淀</span><strong>{summary.reread_book_count || 0}<small> 本重读</small></strong><span className="kpi-sub">{summary.reviews_count || 0} 篇读后感 · {summary.notes_count || 0} 条场次笔记</span></div>
          </section>

          <div className="analytics-row cols-2-1">
            <section className="panel chart-card">
              <div className="card-head"><div><h3>从共读到自主 · 阅读方式年度轨迹</h3><p>追踪孩子从父母陪伴阅读，走向独立阅读与听书的过程</p></div></div>
              {modeTotal > 0 && (
                <div className="mode-legend-row">
                  <span><i style={{ background: '#2f6b5e' }} />自主阅读 {summary.mode_shares?.solo || 0}%</span>
                  <span><i style={{ background: '#c99a4b' }} />亲子共读 {summary.mode_shares?.together || 0}%</span>
                  <span><i style={{ background: '#3e6b8c' }} />听有声书 {100 - (summary.mode_shares?.solo || 0) - (summary.mode_shares?.together || 0)}%</span>
                  {readerId && <em className="muted">作为陪伴搭档付出共读时长：{formatMinutes(summary.companion_minutes)}</em>}
                </div>
              )}
              {yearly.length === 0 ? <EmptyState icon={Clock} title="还没有年度阅读数据" compact /> : (
                <div className="year-mode-rows">
                  {[...yearly].reverse().map((y) => (
                    <div className="ym-row" key={y.year}>
                      <div className="ym-label"><strong>{y.year}</strong>{y.age != null && <span>{y.age} 岁</span>}</div>
                      <div className="ym-bar-stack">
                        <div style={{ width: `${y.modeShares.solo}%`, background: '#2f6b5e' }} title={`自主阅读 ${formatMinutes(y.solo_minutes)}`} />
                        <div style={{ width: `${y.modeShares.together}%`, background: '#c99a4b' }} title={`亲子共读 ${formatMinutes(y.together_minutes)}`} />
                        <div style={{ width: `${y.modeShares.audio}%`, background: '#3e6b8c' }} title={`听书 ${formatMinutes(y.audio_minutes)}`} />
                      </div>
                      <div className="ym-nums">
                        <span>自 {y.modeShares.solo}% · 共 {y.modeShares.together}%</span>
                        <em>{formatMinutes(y.minutes)} · 读完 {y.finished} 次</em>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {soloTrend && <div className="insight-banner"><Sprout size={16} /><span>{soloTrend}</span></div>}
              {modeTotal > 0 && (summary.mode_shares?.together || 0) === 0 && <p className="form-note">小提示：记录场次时把「阅读方式」选为「亲子共读 / 伴读」，这里就能画出孩子从被陪伴到自主读的曲线。</p>}
            </section>

            <section className="panel chart-card">
              <div className="card-head"><div><h3>重读最多的书</h3><p>会一遍遍翻开的书，才是真正的心头好</p></div></div>
              {(data.rereadBooks || []).length === 0 ? <EmptyState icon={RotateCcw} title="还没有重读两次以上的书" text="读完后再点「再读一次」，重读足迹会出现在这里。" compact /> : (
                <div className="reread-list">
                  {data.rereadBooks.map((b) => (
                    <button type="button" key={b.book_id} className="reread-row" onClick={() => navigate('book', { id: b.book_id })}>
                      <BookCover book={{ title: b.title, authors: b.authors, cover_endpoint: b.cover_endpoint }} className="reread-cover" />
                      <div className="reread-info"><strong>{b.title}</strong><em>{b.authors || '作者未知'}</em><span>{formatMinutes(b.minutes)}</span></div>
                      <div className="reread-count"><strong>{b.reading_count}</strong><span>次翻开</span></div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="panel">
            <div className="card-head"><div><h3>一年一本书架</h3><p>每一年的阅读量、阅读方式构成与当年读完的代表书目</p></div></div>
            {yearly.length === 0 ? <EmptyState title="还没有年度数据" compact /> : (
              <div className="year-shelf-grid">
                {[...yearly].reverse().map((y) => (
                  <div className="year-shelf-card" key={y.year}>
                    <div className="ysc-head">
                      <div><strong>{y.year} 年</strong>{y.age != null && <span className="age-chip">{y.age} 岁</span>}</div>
                      <em>{formatMinutes(y.minutes)} · 活跃 {y.activeDays} 天</em>
                    </div>
                    <div className="ysc-stats">
                      <span>读完 <strong>{y.finished}</strong> 次</span>
                      <span>约 <strong>{formatWordCount(y.est_words) || `${y.pages}页`}</strong></span>
                      <span>{y.categories} 个类别</span>
                    </div>
                    <div className="ysc-mode-bar">
                      <i style={{ width: `${y.modeShares.solo}%`, background: '#2f6b5e' }} />
                      <i style={{ width: `${y.modeShares.together}%`, background: '#c99a4b' }} />
                      <i style={{ width: `${y.modeShares.audio}%`, background: '#3e6b8c' }} />
                    </div>
                    {y.topCategories.length > 0 && <div className="ysc-cats">{y.topCategories.map((c) => <span key={c} className="mini-tag">{c}</span>)}</div>}
                    {y.finishedBooks.length > 0 && (
                      <div className="ysc-books">
                        {y.finishedBooks.slice(0, 10).map((b) => (
                          <button type="button" key={b.book_id} onClick={() => navigate('book', { id: b.book_id })} title={`《${b.title}》· ${b.finished_at} 读完`}>
                            <BookCover book={{ title: b.title, authors: b.authors, cover_endpoint: b.cover_endpoint }} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="panel">
            <div className="card-head">
              <div><h3>成长里程碑时间轴</h3><p>系统根据真实阅读数据自动标记第一次读完、连续坚持、累计字数节点，也记录你亲手写下的成长瞬间</p></div>
              <div className="status-tabs no-print">
                <button type="button" className={msFilter === 'all' ? 'active' : ''} onClick={() => setMsFilter('all')}>全部</button>
                <button type="button" className={msFilter === 'manual' ? 'active' : ''} onClick={() => setMsFilter('manual')}>家长手记</button>
                <button type="button" className={msFilter === 'auto' ? 'active' : ''} onClick={() => setMsFilter('auto')}>自动里程碑</button>
              </div>
            </div>
            {timeline.length === 0 ? <EmptyState title="还没有里程碑" compact /> : (
              <div className="milestone-timeline">
                {timeline.map((m) => (
                  <div className={`ms-item ${m.source === 'manual' ? 'manual' : 'auto'}`} key={m.uid}>
                    <div className={`ms-dot ${m.source}`}>{m.source === 'manual' ? <Heart size={12} /> : <Sparkles size={12} />}</div>
                    <div className="ms-body">
                      <div className="ms-top">
                        <div>
                          <span className="ms-date">{fmtDate(m.date)}</span>
                          {m.reader && readerId === '' && <span className="ms-reader"> · {m.reader.name}</span>}
                          <span className="ms-cat">{m.source === 'manual' ? '手记 · ' : ''}{AUTO_CAT_LABEL[m.category] || m.category || '里程碑'}</span>
                        </div>
                        {m.source === 'manual' && (
                          <button type="button" className="icon-btn tiny danger no-print" onClick={() => setMsToDelete(m)} title="删除这条手记" aria-label="删除手记"><Trash2 size={13} /></button>
                        )}
                      </div>
                      <strong className="ms-title">{m.title}</strong>
                      {m.text && <p className="ms-text">{m.text}</p>}
                      {m.book_id && m.source === 'manual' && <button type="button" className="link-btn tiny-link no-print" onClick={() => navigate('book', { id: m.book_id })}>查看关联书籍</button>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {data.reviews.length > 0 && (
            <section className="panel">
              <div className="card-head"><div><h3>读后感精选</h3><p>读完一本书后留下的完整思考</p></div></div>
              <div className="journey-reviews-grid">
                {data.reviews.map((r) => (
                  <article className="journey-review-card" key={r.reading_id}>
                    <div className="jrc-top">
                      <button type="button" className="link-btn" onClick={() => navigate('book', { id: r.book_id })}>《{r.title}》</button>
                      {r.rating > 0 && <Stars value={r.rating} size={13} />}
                    </div>
                    <p>{r.review}</p>
                    <div className="jrc-foot">{r.reader?.name} · {fmtDate(r.date)}</div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {msModal && (
        <MilestoneModal
          readers={readers}
          defaultReaderId={readerId ? Number(readerId) : readers[0]?.id}
          onClose={() => setMsModal(false)}
          onSaved={() => { setMsModal(false); load(); bump?.(); }}
          toast={toast}
        />
      )}

      <ConfirmModal
        open={Boolean(msToDelete)}
        onClose={() => setMsToDelete(null)}
        onConfirm={removeMilestone}
        title="删除这条成长手记？"
        message={msToDelete ? `「${msToDelete.title}」（${fmtDate(msToDelete.date)}）将被移除。` : ''}
        confirmLabel="删除手记"
        danger
        busy={deleting}
      />
    </div>
  );
}

function MilestoneModal({ readers, defaultReaderId, onClose, onSaved, toast }) {
  const [readerId, setReaderId] = useState(String(defaultReaderId || readers[0]?.id || ''));
  const [date, setDate] = useState(todayStr());
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('independent');
  const [note, setNote] = useState('');
  const [books, setBooks] = useState([]);
  const [bookId, setBookId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { api('/books?shelfState=owned').then((r) => setBooks(r.items || [])).catch(() => {}); }, []);

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!title.trim()) { setError('请写下这个值得纪念的瞬间'); return; }
    setSaving(true);
    try {
      await api('/milestones', { method: 'POST', body: { reader_id: Number(readerId), book_id: bookId ? Number(bookId) : null, date, title: title.trim(), category, note: note.trim() } });
      toast?.('已记下这一成长时刻', 'success');
      onSaved?.();
    } catch (err) { setError(err.message); setSaving(false); }
  };

  return (
    <Modal
      open
      onClose={saving ? undefined : onClose}
      title="记一笔成长里程碑"
      subtitle="比如第一次独立读完一章英文书、第一次写满一页读书笔记、获得阅读奖状……"
      size="md"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
          <button type="submit" form="ms-form" className="btn btn-primary" disabled={saving}>{saving ? <Spinner size={15} /> : null}保存里程碑</button>
        </>
      )}
    >
      <form id="ms-form" className="stack-16" onSubmit={submit}>
        <div className="form-grid two">
          <Field label="是哪位家人的时刻？" required>
            <select className="input select" value={readerId} onChange={(e) => setReaderId(e.target.value)}>
              {readers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label="发生日期" required><input type="date" className="input" value={date} max={todayStr()} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <Field label="里程碑标题" required>
          <input className="input" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} placeholder="例如：第一次不靠提醒、自己独立读完一整本书" />
        </Field>
        <div className="form-grid two">
          <Field label="分类">
            <select className="input select" value={category} onChange={(e) => setCategory(e.target.value)}>
              {Object.entries(MILESTONE_CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="关联一本书" hint="可选">
            <select className="input select" value={bookId} onChange={(e) => setBookId(e.target.value)}>
              <option value="">不关联具体书籍</option>
              {books.slice(0, 200).map((b) => <option key={b.id} value={b.id}>{b.title}</option>)}
            </select>
          </Field>
        </div>
        <Field label="当时的细节与感受" hint="多年后再看会非常珍贵">
          <textarea className="input textarea" rows="4" value={note} onChange={(e) => setNote(e.target.value)} placeholder="那天发生了什么？他/她说了什么让你惊喜的话？" />
        </Field>
        {error && <div className="inline-alert error"><span>{error}</span></div>}
      </form>
    </Modal>
  );
}
