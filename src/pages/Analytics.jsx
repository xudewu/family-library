import React, { useEffect, useMemo, useState } from 'react';
import {
  Award, BookOpen, CalendarDays, Clock, Flame, Library, Printer, Repeat2, Sparkles, Sprout, TrendingDown, TrendingUp, Users, Target, NotebookPen, ArrowUpRight, AlertCircle, Heart, Wallet, ClipboardCheck, Gauge, PauseCircle,
} from 'lucide-react';
import { api, qs, exportPdfFile } from '../api.js';
import { Avatar, BookCover, EmptyState, LoadingBlock, Spinner, ProgressBar } from '../components/ui.jsx';
import { BarChart, DonutChart, Heatmap, Ring, DONUT_COLORS } from '../components/charts.jsx';
import ReviewPanel from '../components/ReviewPanel.jsx';
import CollectionPanel from '../components/CollectionPanel.jsx';
import { addDays, fmtDate, fmtShortDate, formatDateRange, formatHours, formatMinutes, formatWordCount, relativeDate, todayStr } from '../utils.js';

const PRESETS = [
  { key: '7d', label: '近 7 天' },
  { key: '30d', label: '近 30 天' },
  { key: '90d', label: '近 90 天' },
  { key: 'year', label: '今年' },
  { key: 'all', label: '全部' },
  { key: 'custom', label: '自定义' },
];

const INSIGHT_ICONS = { calendar: CalendarDays, clock: Clock, repeat: Repeat2, book: BookOpen, library: Library, award: Award, flame: Flame, sprout: Sprout, heart: Heart };

export default function Analytics({ readers, initialReaderId = null, initialTab = 'report', dataVersion, navigate, toast, onLog }) {
  const [tab, setTab] = useState(initialTab || 'report');
  const [readerId, setReaderId] = useState(initialReaderId ? String(initialReaderId) : '');
  const [preset, setPreset] = useState('30d');
  const [customFrom, setCustomFrom] = useState(addDays(todayStr(), -29));
  const [customTo, setCustomTo] = useState(todayStr());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);

  useEffect(() => { if (initialTab) setTab(initialTab); }, [initialTab]);

  useEffect(() => {
    if (initialReaderId) setReaderId(String(initialReaderId));
  }, [initialReaderId]);

  useEffect(() => {
    let alive = true;
    if (preset === 'custom' && (!customFrom || !customTo || customFrom > customTo)) {
      setError('开始日期不能晚于结束日期');
      return undefined;
    }
    setLoading(true);
    const params = readerId ? { readerId } : {};
    if (preset === 'custom') { params.from = customFrom; params.to = customTo; }
    else params.range = preset;
    const t = setTimeout(() => {
      api(`/analytics${qs(params)}`).then((res) => {
        if (alive) { setData(res); setError(''); }
      }).catch((err) => { if (alive) setError(err.message || '分析加载失败'); })
        .finally(() => { if (alive) setLoading(false); });
    }, preset === 'custom' ? 350 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [readerId, preset, customFrom, customTo, dataVersion]);

  const selectedReader = readerId ? readers.find((r) => String(r.id) === String(readerId)) : null;

  const handleExport = async () => {
    if (!data) return;
    if (!window.familyShelf?.exportPdf) { window.print(); return; }
    setExporting(true);
    try {
      const who = selectedReader ? selectedReader.name : '全家';
      const res = await exportPdfFile({ defaultName: `${who}的阅读报告-${data.range.from}-${data.range.to}.pdf`, landscape: true });
      if (res?.ok) toast?.(`PDF 报告已保存：${res.filePath}`, 'success');
      else if (!res?.canceled) toast?.(res?.error || '导出 PDF 失败', 'error');
    } catch (err) {
      toast?.(err.message || '导出 PDF 失败', 'error');
    } finally {
      setExporting(false);
    }
  };

  const dailySeries = useMemo(() => {
    if (!data) return [];
    const { range, daily, weekly, monthly } = data;
    if (range.days <= 45) {
      return daily.map((d) => ({ label: fmtShortDate(d.date), tipTitle: fmtDate(d.date), value: d.minutes, sub: d.sessions ? `${d.sessions} 次` : '没有阅读', date: d.date }));
    }
    if (range.days <= 180) {
      return weekly.map((w) => ({ label: w.week_start.slice(5).replace('-', '/'), tipTitle: `${fmtDate(w.week_start)} 起的一周`, value: w.minutes, sub: `${w.sessions} 次 · 读完 ${w.finished} 本`, date: w.week_start }));
    }
    return monthly.map((m) => ({ label: m.label, tipTitle: `${m.month.slice(0, 4)} 年 ${Number(m.month.slice(5))} 月`, value: m.minutes, sub: `${m.sessions} 次 · 读完 ${m.finished} 本`, date: m.month }));
  }, [data]);

  const chartTitle = data ? (data.range.days <= 45 ? '每日阅读时长' : data.range.days <= 180 ? '每周阅读时长' : '每月阅读时长') : '阅读时长';
  const chartEvery = Math.max(1, Math.ceil(dailySeries.length / (data?.range.days <= 14 ? 7 : 8)));

  const topBooks = data?.topBooks || [];
  const donutItems = (data?.categories || []).slice(0, 6).map((c, i) => ({ ...c, label: c.category, value: c.minutes, color: DONUT_COLORS[i % DONUT_COLORS.length] }));
  const readerBreakdown = (data?.readerBreakdown || []).filter((r) => r.minutes > 0 || r.finished > 0 || r.sessions > 0);
  const maxReaderMinutes = Math.max(...readerBreakdown.map((r) => r.minutes), 1);

  return (
    <div className="page analytics-page">
      <header className="page-head no-print">
        <div>
          <span className="eyebrow">看见习惯 · 总结过去</span>
          <h1>阅读分析与复盘</h1>
          <p>从时间里看见阅读的规律，定期做一次复盘总结，也把家里的藏书盘清楚。</p>
        </div>
        <div className="page-head-actions">
          {tab === 'report' && (
            <button type="button" className="btn btn-outline" onClick={handleExport} disabled={exporting || !data}>
              {exporting ? <Spinner size={16} /> : <Printer size={16} />}{exporting ? '正在生成 PDF…' : '导出 PDF 报告'}
            </button>
          )}
        </div>
      </header>

      <div className="status-tabs analytics-subtabs no-print">
        <button type="button" className={tab === 'report' ? 'active' : ''} onClick={() => setTab('report')}><Clock size={15} />阅读规律报告</button>
        <button type="button" className={tab === 'review' ? 'active' : ''} onClick={() => setTab('review')}><ClipboardCheck size={15} />周期复盘总结</button>
        <button type="button" className={tab === 'collection' ? 'active' : ''} onClick={() => setTab('collection')}><Wallet size={15} />藏书盘点与购置</button>
      </div>

      {tab === 'review' && <ReviewPanel readers={readers} dataVersion={dataVersion} toast={toast} />}
      {tab === 'collection' && <CollectionPanel navigate={navigate} dataVersion={dataVersion} toast={toast} />}

      <div className={`analytics-controls no-print ${tab !== 'report' ? 'hidden-tab-pane' : ''}`}>
        <div className="reader-chips">
          <button type="button" className={!readerId ? 'active' : ''} onClick={() => setReaderId('')}><Users size={15} />全家</button>
          {readers.map((r) => (
            <button type="button" key={r.id} className={String(readerId) === String(r.id) ? 'active' : ''} onClick={() => setReaderId(String(r.id))}>
              <Avatar reader={r} size={22} />{r.name}
            </button>
          ))}
        </div>
        <div className="range-controls">
          <div className="range-presets">
            {PRESETS.map((p) => <button type="button" key={p.key} className={preset === p.key ? 'active' : ''} onClick={() => setPreset(p.key)}>{p.label}</button>)}
          </div>
          {preset === 'custom' && (
            <div className="custom-range">
              <input type="date" className="input input-sm" value={customFrom} max={todayStr()} onChange={(e) => setCustomFrom(e.target.value)} />
              <span>至</span>
              <input type="date" className="input input-sm" value={customTo} max={todayStr()} onChange={(e) => setCustomTo(e.target.value)} />
            </div>
          )}
        </div>
      </div>

      {tab === 'report' && error && <div className="inline-alert error no-print"><AlertCircle size={16} /><span>{error}</span></div>}

      {tab === 'report' && (!data && loading ? <LoadingBlock text="正在计算阅读规律…" /> : !data ? (
        <EmptyState icon={AlertCircle} title="暂时无法生成分析" text={error || '请稍后再试'} />
      ) : (
        <div className={`analytics-report ${loading ? 'is-loading' : ''}`}>
          {/* 报告头 */}
          <section className="report-head">
            <div>
              <span className="eyebrow">READING REPORT · {data.range.from.slice(0, 4)}</span>
              <h2>{selectedReader ? `${selectedReader.name}的阅读报告` : '全家的阅读报告'}</h2>
              <p>{formatDateRange(data.range.from, data.range.to)} · 共 {data.range.days} 天{selectedReader ? ` · ${selectedReader.relation || '家庭成员'}` : ` · ${readerBreakdown.length} 位家人参与`}</p>
              <div className="report-keywords">
                {data.insights.slice(0, 3).map((ins) => <span key={ins.title}>{ins.title}</span>)}
              </div>
            </div>
            {selectedReader && data.goal ? (
              <div className="report-goal">
                <Ring percent={data.goal.percent} size={96} stroke={9} color={selectedReader.color}>
                  <strong>{data.goal.finished}<small>/{data.goal.target || '—'}</small></strong>
                  <span>{data.goal.year} 目标</span>
                </Ring>
                <div>
                  <em>年度阅读目标</em>
                  <strong>{data.goal.target ? (data.goal.finished >= data.goal.target ? '目标已达成！' : `还差 ${data.goal.target - data.goal.finished} 本`) : '未设置目标'}</strong>
                  <span>已读完 {data.goal.finished} 本</span>
                </div>
              </div>
            ) : (
              <div className="report-head-note">
                <Sparkles size={18} />
                <div><strong>{formatMinutes(data.metrics.totalMinutes)}</strong><span>这段时间全家一起读过的时光</span></div>
              </div>
            )}
          </section>

          {/* KPI */}
          <section className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-top"><span className="stat-icon tone-clay"><Clock size={19} /></span><em>阅读时长</em></div>
              <strong className="kpi-num">{formatHours(data.metrics.totalMinutes)}<small>小时</small></strong>
              <span className="kpi-sub">
                {data.metrics.deltaPercent == null
                  ? (data.metrics.prevMinutes === 0 ? '上期暂无记录' : `上期 ${formatMinutes(data.metrics.prevMinutes)}`)
                  : (
                    <>
                      {data.metrics.deltaPercent >= 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
                      较上期 {data.metrics.deltaPercent >= 0 ? '+' : ''}{data.metrics.deltaPercent}%
                    </>
                  )}
              </span>
            </div>
            <div className="kpi-card">
              <div className="kpi-top"><span className="stat-icon tone-green"><BookOpen size={19} /></span><em>阅读次数</em></div>
              <strong className="kpi-num">{data.metrics.totalSessions}<small>次</small></strong>
              <span className="kpi-sub">平均每次 {data.metrics.avgMinutesPerSession} 分钟</span>
            </div>
            <div className="kpi-card">
              <div className="kpi-top"><span className="stat-icon tone-gold"><Award size={19} /></span><em>读完的书</em></div>
              <strong className="kpi-num">{data.metrics.finishedCount}<small>本</small></strong>
              <span className="kpi-sub">这段时间翻开 {data.metrics.distinctBooks} 本 · 新开始 {data.metrics.startedCount} 次</span>
            </div>
            <div className="kpi-card">
              <div className="kpi-top"><span className="stat-icon tone-blue"><CalendarDays size={19} /></span><em>活跃天数</em></div>
              <strong className="kpi-num">{data.metrics.activeDays}<small>/{data.metrics.days} 天</small></strong>
              <span className="kpi-sub">活跃率 {data.metrics.activeRate}% · 连续 {data.metrics.currentStreak} 天</span>
            </div>
            <div className="kpi-card">
              <div className="kpi-top"><span className="stat-icon tone-rose"><NotebookPen size={19} /></span><em>阅读笔记</em></div>
              <strong className="kpi-num">{data.metrics.notesCount}<small>篇</small></strong>
              <span className="kpi-sub">最长连续阅读 {data.metrics.longestStreak} 天</span>
            </div>
          </section>

          {/* 体量、速度与阅读方式 */}
          <section className="panel volume-strip">
            <div className="vol-item"><Gauge size={18} /><div><em>估算阅读量</em><strong>{formatWordCount(data.metrics.estimatedWords) || '待补字数'}</strong><span>{data.metrics.finishedWords ? `读完书目全书约 ${formatWordCount(data.metrics.finishedWords)}` : '按已读页数与全书字数估算'}</span></div></div>
            <div className="vol-item"><BookOpen size={18} /><div><em>阅读速度参考</em><strong>{data.metrics.pagesPerHour ? `${data.metrics.pagesPerHour} 页/时` : '—'}</strong><span>{data.metrics.wordsPerMinute ? `约 ${data.metrics.wordsPerMinute} 字/分钟` : '记录页码后自动计算'}</span></div></div>
            <div className="vol-item"><Heart size={18} /><div><em>阅读方式构成</em><strong>自读 {data.metrics.soloShare}% · 共读 {data.metrics.togetherShare}%</strong><span>{selectedReader ? `作为陪伴者付出 ${formatMinutes(data.metrics.partnerAccompanyMinutes)}` : `共读时长 ${formatMinutes(data.metrics.togetherMinutes)}`}</span></div></div>
            <div className="vol-item"><NotebookPen size={18} /><div><em>读后感沉淀</em><strong>{data.metrics.reviewsCount || 0} 篇</strong><span>含整本读后感的次数</span></div></div>
          </section>

          {/* 阅读规律 */}
          <section className="insights-panel">
            <div className="insights-head">
              <div><span className="eyebrow light">PATTERNS</span><h3>阅读规律速写</h3></div>
              <span className="insights-note">基于所选时间范围内的 {data.metrics.totalSessions} 次阅读记录自动生成</span>
            </div>
            <div className="insights-grid">
              {data.insights.map((ins, i) => {
                const Icon = INSIGHT_ICONS[ins.icon] || Sparkles;
                return (
                  <div className="insight-item" key={i}>
                    <span className="insight-icon"><Icon size={18} /></span>
                    <div><strong>{ins.title}</strong><p>{ins.text}</p></div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 趋势 + 星期 */}
          <section className="analytics-row cols-2-1">
            <div className="panel chart-card">
              <div className="card-head">
                <div><h3>{chartTitle}</h3><p>{data.range.days <= 45 ? '每天的阅读分钟数，柱子越高读得越久' : data.range.days <= 180 ? '每周累计阅读分钟数' : '每月累计阅读分钟数'}</p></div>
                <span className="chart-legend"><i />阅读时长</span>
              </div>
              <BarChart data={dailySeries} height={252} xEvery={chartEvery} color="#B4532A" valueSuffix="分钟" />
            </div>
            <div className="panel chart-card">
              <div className="card-head">
                <div><h3>一周阅读节奏</h3><p>每个星期几的日均阅读时长</p></div>
              </div>
              <BarChart
                data={data.weekday.map((w) => ({ label: w.label, tipTitle: `${w.label} · 日均`, value: w.avg_minutes, sub: `共 ${w.minutes} 分钟` }))}
                height={252} xEvery={1} color="#2F6B5E" valueSuffix="分钟/天" emptyText="还没有足够的阅读记录"
              />
            </div>
          </section>

          {/* 书籍排行 + 类别 */}
          <section className="analytics-row cols-2-1">
            <div className="panel top-books-card">
              <div className="card-head">
                <div><h3>读得最多的书</h3><p>按阅读次数排序：同一本书每开始一次阅读（含重读）计一次，共翻开 {topBooks.length} 本书</p></div>
              </div>
              {topBooks.length === 0 ? <EmptyState icon={BookOpen} title="这段时间还没有翻开的书" compact /> : (
                <div className="top-books-table">
                  <div className="tb-row tb-head">
                    <span>#</span><span>书名</span><span>阅读次数</span><span>累计时长</span><span>读完</span><span>参与读者</span><span>最近阅读</span>
                  </div>
                  {topBooks.slice(0, 8).map((b, i) => (
                    <button type="button" className="tb-row" key={b.book_id} onClick={() => navigate('book', { id: b.book_id })}>
                      <span className={`rank ${i < 3 ? `rank-${i + 1}` : ''}`}>{String(i + 1).padStart(2, '0')}</span>
                      <span className="tb-book"><BookCover book={{ title: b.title, authors: b.authors, cover_endpoint: `/api/books/${b.book_id}/cover` }} className="tb-cover" /><span><strong>{b.title}</strong><em>{b.authors || '作者未知'} · {b.category || '未分类'}</em></span></span>
                      <span className="tb-count"><strong>{b.reading_count}</strong><em>次</em>{b.reading_count > 1 && <i>含重读</i>}</span>
                      <span>{b.minutes ? formatMinutes(b.minutes) : '—'}<em className="tb-sub">{b.session_count} 次记录</em></span>
                      <span>{b.finished_count > 0 ? <b className="tb-finished">{b.finished_count} 次</b> : <span className="muted">—</span>}</span>
                      <span className="tb-readers">{b.readers.slice(0, 3).map((r) => <Avatar key={r.id} reader={r} size={24} />)}</span>
                      <span>{b.last_read ? relativeDate(b.last_read) : '—'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="panel chart-card">
              <div className="card-head"><div><h3>偏爱类别</h3><p>阅读时长在不同类别中的占比</p></div></div>
              {donutItems.length === 0 ? <EmptyState icon={Library} title="还没有类别数据" compact /> : (
                <DonutChart items={donutItems} total={data.metrics.totalMinutes} centerLabel={`${formatHours(data.metrics.totalMinutes)} 小时`} centerSub="阅读时长" />
              )}
            </div>
          </section>

          {/* 热力图 + 右侧 */}
          <section className="analytics-row cols-2-1">
            <div className="panel chart-card">
              <div className="card-head">
                <div><h3>阅读日历</h3><p>每一格是一天，颜色越深表示读得越久（截至结束日的最近 20 周）</p></div>
              </div>
              <Heatmap daily={data.heatmap || data.daily} />
            </div>
            {selectedReader ? (
              <div className="panel streak-card">
                <div className="card-head"><div><h3>坚持与目标</h3><p>{selectedReader.name} 的阅读节奏</p></div></div>
                <div className="streak-hero">
                  <Ring percent={data.goal?.percent || 0} size={118} stroke={10} color={selectedReader.color}>
                    <strong>{data.metrics.currentStreak}<small>天</small></strong>
                    <span>连续阅读</span>
                  </Ring>
                  <div className="streak-facts">
                    <div><em>年度目标</em><strong>{data.goal?.target ? `${data.goal.finished} / ${data.goal.target} 本` : '未设置'}</strong></div>
                    <div><em>最长连续</em><strong>{data.metrics.longestStreak} 天</strong></div>
                    <div><em>活跃率</em><strong>{data.metrics.activeRate}%</strong></div>
                    <div><em>日均时长</em><strong>{data.metrics.days ? Math.round(data.metrics.totalMinutes / data.metrics.days) : 0} 分钟</strong></div>
                  </div>
                </div>
                <div className="streak-note"><Flame size={16} /><span>{data.metrics.currentStreak >= 3 ? `已经连续阅读 ${data.metrics.currentStreak} 天，别打断这股势头。` : '每天固定读一会儿，连续天数会慢慢长起来。'}</span></div>
              </div>
            ) : (
              <div className="panel reader-compare-card">
                <div className="card-head"><div><h3>家庭成员对比</h3><p>这段时间谁读得最多</p></div></div>
                {readerBreakdown.length === 0 ? <EmptyState icon={Users} title="还没有家人阅读" compact /> : (
                  <div className="compare-list">
                    {readerBreakdown.map((r) => (
                      <button type="button" className="compare-row" key={r.id} onClick={() => { setReaderId(String(r.id)); }}>
                        <Avatar reader={r} size={34} />
                        <div className="compare-info">
                          <div><strong>{r.name}</strong><em>{r.relation || '家庭成员'}</em><span>{formatMinutes(r.minutes)}</span></div>
                          <div className="compare-bar"><i style={{ width: `${Math.max(5, (r.minutes / maxReaderMinutes) * 100)}%`, background: r.color }} /></div>
                          <div className="compare-sub"><span>读完 {r.finished} 本</span><span>{r.sessions} 次阅读</span><span>{r.active_days} 天活跃</span></div>
                        </div>
                        <ArrowUpRight size={15} className="compare-arrow" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {(data.stalledReadings || []).length > 0 && (
            <section className="panel stalled-panel no-print">
              <div className="card-head">
                <div><h3>停下来好一阵子的书</h3><p>以下阅读超过 14 天没有新场次，可以决定续读、暂停还是坦诚地弃读</p></div>
              </div>
              <div className="stalled-grid">
                {data.stalledReadings.map((s) => (
                  <div className="stalled-card" key={s.reading_id}>
                    <div className="stalled-top"><strong>《{s.book.title}》</strong><span>{s.days_idle} 天未读</span></div>
                    <p>{s.reader?.name} · 进度 {Math.round(s.progress)}%{s.last_read ? ` · 上次 ${relativeDate(s.last_read)}` : '从未记录场次'}</p>
                    <ProgressBar value={s.progress} thin color="var(--gold)" />
                    <div className="stalled-btns">
                      {onLog && <button type="button" className="btn btn-primary btn-xs" onClick={() => onLog({ readingId: s.reading_id })}>记录进度</button>}
                      <button type="button" className="btn btn-ghost btn-xs" onClick={() => navigate('book', { id: s.book.id })}>去处理状态</button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <p className="report-foot">由「家藏书架」在本机生成 · {fmtDate(todayStr())} · 阅读次数按阅读记录计（含重读），阅读规律基于每次阅读的日期、开始时间与时长</p>
        </div>
      ))}
    </div>
  );
}
