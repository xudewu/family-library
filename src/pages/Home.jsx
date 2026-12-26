import React, { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Clock, Library, NotebookPen, Plus, Quote, ScanBarcode, Search, Sparkles, Users, Flame, CalendarClock, ClipboardCheck, Timer, Heart, AlertTriangle, Smartphone } from 'lucide-react';
import { api } from '../api.js';
import { Avatar, BookCover, EmptyState, ProgressBar, SectionHead, StatusBadge, Stars } from '../components/ui.jsx';
import { triggerTimerStart } from '../components/FocusTimer.jsx';
import { fmtDate, formatHours, formatMinutes, greeting, relativeDate, todayStr, PACE_LABEL } from '../utils.js';

export default function Home({ overview, navigate, onAdd, onStartReading, onLog, onReview, bump, onMobilePair }) {
  if (!overview) return null;
  const { stats, readers, currentlyReading, recentNotes, recentBooks, featuredBooks, familyName } = overview;
  const today = todayStr();
  const dateText = `${fmtDate(today)} · ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date().getDay()]}`;
  const leaderboard = [...readers].sort((a, b) => (b.stats.monthMinutes || 0) - (a.stats.monthMinutes || 0));
  const maxMonth = Math.max(...leaderboard.map((r) => r.stats.monthMinutes || 0), 1);
  const heroBooks = (featuredBooks.length ? featuredBooks : recentBooks).slice(0, 3);
  const hasData = stats.books > 0 || stats.readers > 0;
  const [plans, setPlans] = useState([]);
  const [stalled, setStalled] = useState([]);

  useEffect(() => {
    let alive = true;
    Promise.all([api('/plans').catch(() => ({ items: [] })), api('/analytics?range=30d').catch(() => ({ stalledReadings: [] }))])
      .then(([p, a]) => {
        if (!alive) return;
        setPlans((p.items || []).filter((x) => x.status === 'active' && x.kind !== 'queue'));
        setStalled((a.stalledReadings || []).slice(0, 3));
      });
    return () => { alive = false; };
  }, [overview]);

  const urgentPlans = [...plans].sort((a, b) => {
    const rank = { overdue: 0, behind: 1, upcoming: 2, on_track: 3 };
    return (rank[a.pace] ?? 5) - (rank[b.pace] ?? 5) || String(a.end_date).localeCompare(String(b.end_date));
  }).slice(0, 3);

  return (
    <div className="page home-page">
      <header className="home-top">
        <div>
          <span className="eyebrow">{dateText}</span>
          <h1>{greeting()}，{familyName}</h1>
          <p>{stats.readingNow > 0 ? `此刻有 ${stats.readingNow} 本书正被翻开，今天也读几页吧。` : '书架安静地等着下一本书，今天也读几页吧。'}</p>
        </div>
        <div className="home-top-actions">
          <button type="button" className="search-pill" onClick={() => navigate('books')}><Search size={16} /><span>在藏书中搜索…</span></button>
          <button type="button" className="btn btn-outline" onClick={onMobilePair}><Smartphone size={17} />手机扫码录入</button>
          <button type="button" className="btn btn-primary" onClick={onAdd}><ScanBarcode size={17} />扫码添书</button>
        </div>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <span className="hero-kicker"><Sparkles size={14} /> 今日书房</span>
          <h2>把一家人的阅读，<br />收进一座书房。</h2>
          <p>用手机扫一下书背的条形码，自动查重、补全书目并记下完整档案；把每次翻开书的时间、进度与感想留下来，慢慢看见一家人的阅读轨迹。</p>
          <div className="hero-actions">
            <button type="button" className="btn btn-cream" onClick={onAdd}><Plus size={17} />添加图书</button>
            <button type="button" className="btn btn-hero-ghost" onClick={() => onLog({})}><BookOpen size={17} />记录一次阅读</button>
          </div>
          <div className="hero-stats">
            <div><strong>{stats.books}</strong><span>本藏书</span></div>
            <i />
            <div><strong>{stats.readers}</strong><span>位家人</span></div>
            <i />
            <div><strong>{formatHours(stats.monthMinutes)}<small>h</small></strong><span>本月阅读</span></div>
            <i />
            <div><strong>{stats.finishedTotal}</strong><span>次读完</span></div>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="hero-glow" />
          {heroBooks.map((b, i) => (
            <button type="button" key={b.id} className={`hero-book hb-${i}`} onClick={() => navigate('book', { id: b.id })} tabIndex={-1}>
              <BookCover book={b} />
            </button>
          ))}
          {heroBooks.length === 0 && <div className="hero-empty-books"><Library size={42} /><span>你的第一本书<br />会出现在这里</span></div>}
          <div className="hero-ring" />
        </div>
      </section>

      <section className="stat-grid">
        <div className="stat-card">
          <span className="stat-icon tone-clay"><Library size={20} /></span>
          <div><em>藏书总量</em><strong>{stats.books}<small>本</small></strong><span>{stats.categories.length ? `覆盖 ${stats.categories.length} 个类别 · ${stats.categories[0]?.name || ''}最多` : '从第一本书开始积累'}</span></div>
        </div>
        <div className="stat-card">
          <span className="stat-icon tone-green"><Clock size={20} /></span>
          <div><em>本月阅读</em><strong>{formatHours(stats.monthMinutes)}<small>小时</small></strong><span>共 {stats.totalSessions} 次阅读 · 本周 {formatHours(stats.weekMinutes)} 小时</span></div>
        </div>
        <div className="stat-card">
          <span className="stat-icon tone-gold"><BookOpen size={20} /></span>
          <div><em>正在阅读</em><strong>{stats.readingNow}<small>本</small></strong><span>{currentlyReading.length ? `${new Set(currentlyReading.map((r) => r.reader_id)).size} 位家人正在读` : '还没有人在读，挑一本开始吧'}</span></div>
        </div>
        <div className="stat-card">
          <span className="stat-icon tone-blue"><NotebookPen size={20} /></span>
          <div><em>阅读笔记</em><strong>{stats.notesCount}<small>篇</small></strong><span>累计读完 {stats.finishedTotal} 次 · {stats.readers} 位读者</span></div>
        </div>
      </section>

      {hasData && (
        <section className="home-action-grid">
          <div className="panel home-action-card">
            <div className="ha-head"><CalendarClock size={17} /><strong>计划与期限提醒</strong><button type="button" className="link-btn no-print" onClick={() => navigate('plans')}>全部计划<ArrowRight size={13} /></button></div>
            {urgentPlans.length === 0 ? (
              <p className="ha-empty">还没有进行中的限期计划。给一本想读的书定个读完日期，每天读几页就有方向。</p>
            ) : (
              <div className="ha-list">
                {urgentPlans.map((p) => (
                  <div className="ha-row" key={p.id}>
                    <div className="ha-row-top">
                      <span className="ha-title">{p.title}</span>
                      <em className={`pace-badge pace-${p.pace === 'overdue' ? 'overdue' : p.pace === 'behind' ? 'behind' : 'ok'}`}>{PACE_LABEL[p.pace] || p.pace}</em>
                    </div>
                    <ProgressBar value={p.progress_percent} thin color={p.pace === 'overdue' ? 'var(--danger)' : 'var(--sage)'} />
                    <span className="ha-sub">{p.reader?.name || '全家'} · 完成 {p.progress_percent}%{p.daily_pages_needed > 0 ? ` · 每天需读约 ${p.daily_pages_needed} 页` : ''}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="panel home-action-card">
            <div className="ha-head"><AlertTriangle size={17} /><strong>停下来一阵子的书</strong><button type="button" className="link-btn" onClick={() => navigate('reading')}>阅读记录<ArrowRight size={13} /></button></div>
            {stalled.length === 0 ? (
              <p className="ha-empty">太棒了，正在读的书都保持着连续的节奏，没有超过 14 天停滞的阅读。</p>
            ) : (
              <div className="ha-list">
                {stalled.map((s) => (
                  <div className="ha-row" key={s.reading_id}>
                    <div className="ha-row-top"><span className="ha-title">《{s.book.title}》</span><em className="muted-text">{s.days_idle} 天未读</em></div>
                    <div className="ha-foot-btns">
                      <span className="ha-sub">{s.reader?.name} · {Math.round(s.progress)}%</span>
                      <div>
                        <button type="button" className="btn btn-soft btn-xs" onClick={() => onLog({ readingId: s.reading_id })}>记录</button>
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => navigate('book', { id: s.book.id })}>暂停/弃读</button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="panel home-action-card accent-soft">
            <div className="ha-head"><ClipboardCheck size={17} /><strong>复盘与成长</strong></div>
            <p className="ha-summary">本月已写 <strong>{stats.reviewsCount || 0}</strong> 篇读后感 · 待读队列 <strong>{stats.queueCount || 0}</strong> 本 · 想读清单 <strong>{stats.wishlistCount || 0}</strong> 本</p>
            <div className="ha-quick-btns">
              <button type="button" className="btn btn-primary btn-sm btn-block" onClick={() => navigate('analytics', { tab: 'review' })}><ClipboardCheck size={15} />写本周 / 本月复盘</button>
              <button type="button" className="btn btn-outline btn-sm btn-block" onClick={() => navigate('journey')}><Sparkles size={14} />看阅读历程与里程碑</button>
              <button type="button" className="btn btn-ghost btn-sm btn-block" onClick={() => navigate('books', { shelfState: 'wishlist' })}><Heart size={14} />翻看想读清单</button>
            </div>
          </div>
        </section>
      )}

      {!hasData ? (
        <EmptyState icon={Library} title="书房还是空的" text="添加第一本书，或先载入示例数据看看效果。" >
          <button type="button" className="btn btn-primary" onClick={onAdd}><Plus size={16} />添加第一本书</button>
          <button type="button" className="btn btn-ghost" onClick={() => navigate('settings')}>去设置里载入示例数据</button>
        </EmptyState>
      ) : (
        <div className="home-columns">
          <div className="home-main-col">
            <section className="panel">
              <SectionHead
                title="正在阅读"
                subtitle={currentlyReading.length ? `${currentlyReading.length} 本书正在被翻开` : '还没有正在阅读的书'}
                action={<button type="button" className="link-btn" onClick={() => navigate('reading')}>全部阅读记录<ArrowRight size={15} /></button>}
              />
              {currentlyReading.length === 0 ? (
                <EmptyState icon={BookOpen} title="现在没有人正在读书" text="到藏书里挑一本，为家人开始一次新的阅读。" compact>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('books')}>去挑一本书</button>
                </EmptyState>
              ) : (
                <div className="reading-strip">
                  {currentlyReading.slice(0, 4).map((r) => (
                    <div className="reading-strip-card" key={r.id}>
                      <button type="button" className="rsc-cover" onClick={() => navigate('book', { id: r.book.id })}><BookCover book={r.book} /></button>
                      <div className="rsc-body">
                        <div className="rsc-top">
                          <button type="button" className="rsc-title" onClick={() => navigate('book', { id: r.book.id })}>{r.book.title}</button>
                          <span className="rsc-pct">{Math.round(r.progress)}%</span>
                        </div>
                        <div className="rsc-reader"><Avatar reader={r.reader} size={20} /><span>{r.reader.name}</span><em>{r.last_read ? `上次 ${relativeDate(r.last_read)}` : '刚刚开始'}</em></div>
                        <ProgressBar value={r.progress} color={r.reader.color} />
                        <div className="rsc-foot">
                          <span>{r.total_minutes ? `已读 ${formatMinutes(r.total_minutes)}` : '还没有阅读记录'}</span>
                          <div className="rsc-foot-btns">
                            <button type="button" className="btn btn-ghost btn-xs" title="专注计时" onClick={() => triggerTimerStart(r)}><Timer size={13} /></button>
                            <button type="button" className="btn btn-soft btn-xs" onClick={() => onLog({ reading: r })}><Plus size={13} />记录</button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="panel">
              <SectionHead
                title="最近加入藏书"
                subtitle="新来到书架上的书"
                action={<button type="button" className="link-btn" onClick={() => navigate('books')}>全部藏书<ArrowRight size={15} /></button>}
              />
              {recentBooks.length === 0 ? <EmptyState icon={Library} title="还没有藏书" compact /> : (
                <div className="recent-books">
                  {recentBooks.map((b) => (
                    <button type="button" className="recent-book" key={b.id} onClick={() => navigate('book', { id: b.id })}>
                      <BookCover book={b} />
                      <strong>{b.title}</strong>
                      <span>{b.authors || '作者未知'}</span>
                      <em>{b.reading_count > 0 ? `读过 ${b.reading_count} 次` : '尚未阅读'}</em>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {featuredBooks.length > 0 && (
              <section className="panel">
                <SectionHead title="被读得最多的书" subtitle="按阅读次数排序，看看家里的“人气书目”" action={<button type="button" className="link-btn" onClick={() => navigate('analytics')}>阅读分析<ArrowRight size={15} /></button>} />
                <div className="popular-list">
                  {featuredBooks.slice(0, 5).map((b, i) => (
                    <button type="button" className="popular-row" key={b.id} onClick={() => navigate('book', { id: b.id })}>
                      <span className={`rank rank-${i + 1}`}>{String(i + 1).padStart(2, '0')}</span>
                      <BookCover book={b} className="popular-cover" />
                      <span className="popular-info"><strong>{b.title}</strong><em>{b.authors || '作者未知'} · {b.category || '未分类'}</em></span>
                      <span className="popular-readers">{b.readers.slice(0, 3).map((r) => <Avatar key={r.id} reader={r} size={24} />)}</span>
                      <span className="popular-count"><strong>{b.reading_count}</strong><em>次阅读</em></span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>

          <div className="home-side-col">
            <section className="panel leaderboard-panel">
              <SectionHead title="本月阅读榜" subtitle="按本月阅读时长排序" action={<button type="button" className="link-btn" onClick={() => navigate('analytics')}>分析<ArrowRight size={14} /></button>} />
              {leaderboard.length === 0 ? <EmptyState icon={Users} title="还没有家人" compact /> : (
                <div className="leader-list">
                  {leaderboard.map((r, i) => (
                    <button type="button" className="leader-row" key={r.id} onClick={() => navigate('analytics', { readerId: r.id })}>
                      <span className={`leader-rank ${i === 0 && (r.stats.monthMinutes || 0) > 0 ? 'top' : ''}`}>{i + 1}</span>
                      <Avatar reader={r} size={38} />
                      <div className="leader-info">
                        <div><strong>{r.name}</strong><em>{r.relation || '家庭成员'}</em><span>{formatMinutes(r.stats.monthMinutes || 0)}</span></div>
                        <div className="leader-bar"><i style={{ width: `${Math.max(4, ((r.stats.monthMinutes || 0) / maxMonth) * 100)}%`, background: r.color }} /></div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
              <button type="button" className="panel-foot-link" onClick={() => navigate('readers')}><Users size={15} />管理家庭成员<ArrowRight size={14} /></button>
            </section>

            <section className="panel notes-panel">
              <SectionHead title="最近笔记" subtitle="从书里带走的句子与想法" action={<button type="button" className="link-btn" onClick={() => navigate('notes')}>全部笔记<ArrowRight size={14} /></button>} />
              {recentNotes.length === 0 ? <EmptyState icon={NotebookPen} title="还没有笔记" text="记录阅读时可以顺手写下感想和摘抄。" compact /> : (
                <div className="recent-notes">
                  {recentNotes.slice(0, 3).map((n) => (
                    <button type="button" className="note-snippet" key={n.uid || n.id} onClick={() => navigate('book', { id: n.book.id })}>
                      {(n.quote || n.note) && <p>{n.quote ? <><Quote size={13} />{n.quote}</> : n.note}</p>}
                      <span className="note-snippet-foot">
                        <Avatar reader={n.reader} size={22} />
                        <span><strong>{n.reader?.name}</strong> 读《{n.book?.title}》</span>
                        <em>{relativeDate(n.date)}</em>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="quote-card">
              <Quote size={22} />
              <p>你读过的书，会变成你的一部分。</p>
              <span>今天也留 20 分钟给阅读吧</span>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
