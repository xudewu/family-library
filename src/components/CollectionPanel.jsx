import React, { useEffect, useState } from 'react';
import { Wallet, Library, Layers, PiggyBank, ShoppingBag, ArrowUpRight, BookOpen, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';
import { BookCover, EmptyState, LoadingBlock, ProgressBar } from '../components/ui.jsx';
import { BarChart } from './charts.jsx';
import { formatMoney, formatWordCount, formatDiscount } from '../utils.js';

export default function CollectionPanel({ navigate, dataVersion }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api('/collection/stats')
      .then((d) => { if (alive) { setData(d); setError(''); } })
      .catch((e) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [dataVersion]);

  if (loading && !data) return <LoadingBlock text="正在盘点家里的每一本书…" />;
  if (!data) return <EmptyState title="盘点数据加载失败" text={error} />;

  const s = data.summary || {};
  const otherSpend = Object.entries(s.spendByCurrency || {}).filter(([cur, val]) => cur !== 'CNY' && val > 0);
  const spendSeries = (data.monthlySpend || []).map((m) => ({
    label: m.month.slice(5).replace(/^0/, '') + '月', tipTitle: `${m.month} 购书支出`, value: m.value || 0,
    sub: m.count > 0 ? `购入 ${m.count} 种 · 码洋 ${formatMoney(m.list)}` : '没有记录到当月购书', date: m.month,
  }));
  const hasSpendData = spendSeries.some((x) => x.value > 0);

  const goMissing = (key) => {
    const map = { purchase_price: 'purchase', purchase_date: 'purchase', purchase_channel: 'purchase', word_count: 'word_count', pages: 'pages', published_date: 'published', publisher: 'published', isbn: 'all' };
    navigate('books', { missing: map[key] || '' });
  };

  return (
    <div className="collection-panel-wrap">
      <section className="kpi-grid collection-kpis">
        <div className="kpi-card">
          <div className="kpi-top"><span className="stat-icon tone-clay"><Library size={19} /></span><em>在架藏书</em></div>
          <strong className="kpi-num">{s.ownedCount}<small>种</small></strong>
          <span className="kpi-sub">共 {s.copiesTotal} 册（含复本） · 想读清单 {s.wishlistCount} 本</span>
        </div>
        <div className="kpi-card">
          <div className="kpi-top"><span className="stat-icon tone-green"><Wallet size={19} /></span><em>购书实付</em></div>
          <strong className="kpi-num">{formatMoney(s.cnySpent || 0)}</strong>
          <span className="kpi-sub">码洋 {formatMoney(s.cnyList || 0)}{s.discount ? ` · 平均 ${formatDiscount(s.discount)}` : ''}{otherSpend.length ? ` · 另有 ${otherSpend.map(([c, v]) => formatMoney(v, c)).join(' / ')}` : ''}</span>
        </div>
        <div className="kpi-card">
          <div className="kpi-top"><span className="stat-icon tone-gold"><PiggyBank size={19} /></span><em>未读库存占用</em></div>
          <strong className="kpi-num">{s.unreadCount}<small>本未读</small></strong>
          <span className="kpi-sub">未读码洋 {formatMoney(s.unreadListValue || 0)} · 实付 {formatMoney(s.unreadSpentKnown || 0)}</span>
        </div>
        <div className="kpi-card">
          <div className="kpi-top"><span className="stat-icon tone-blue"><BookOpen size={19} /></span><em>藏书消化率</em></div>
          <strong className="kpi-num">{s.readRate || 0}<small>%</small></strong>
          <span className="kpi-sub">{s.touchedCount} 本被读过 · {s.finishedCount} 本读完过</span>
        </div>
        <div className="kpi-card">
          <div className="kpi-top"><span className="stat-icon tone-rose"><Layers size={19} /></span><em>藏书总字数</em></div>
          <strong className="kpi-num collection-word-num">{formatWordCount(s.wordCountTotal) || '—'}</strong>
          <span className="kpi-sub">已标注字数 {s.wordCountKnown}/{s.ownedCount} 本</span>
        </div>
      </section>

      {s.spendMissingDateCount > 0 && (
        <div className="inline-alert warn no-print">
          <ShoppingBag size={16} />
          <span>有 {s.spendMissingDateCount} 本书填写了实付金额（共 {formatMoney(s.spendMissingDateAmount)}）但没填购买日期，因此未计入下方月度购书曲线。<button type="button" className="link-btn" onClick={() => goMissing('purchase_date')}>去补购买日期</button></span>
        </div>
      )}

      <section className="analytics-row cols-2-1">
        <div className="panel chart-card">
          <div className="card-head"><div><h3>近 12 个月购书支出</h3><p>按购买日期归集的人民币实付金额（元），看清什么时候买书最“上头”</p></div></div>
          {hasSpendData ? <BarChart data={spendSeries} height={236} xEvery={1} color="#2F6B5E" valueSuffix="元" /> : (
            <EmptyState icon={Wallet} title="还没有可归集的购书支出" text="在图书「购置与收藏档案」里填上实付金额与购买日期，这里就会出现每月买书趋势。" compact />
          )}
        </div>
        <div className="panel chart-card">
          <div className="card-head"><div><h3>购买渠道分布</h3><p>书都是从哪里买回来的</p></div></div>
          {data.channels.length === 0 ? <EmptyState title="暂无数据" compact /> : (
            <div className="channel-list">
              {data.channels.slice(0, 7).map((c) => (
                <div className="channel-row" key={c.name}>
                  <div className="ch-top"><strong>{c.name}</strong><span>{c.count} 种 · 实付 {formatMoney(c.spend)}</span></div>
                  <div className="ch-bar"><i style={{ width: `${Math.max(3, c.share)}%` }} /><em>{c.unread > 0 ? `${c.unread} 本未读` : '全部读过'}</em></div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="analytics-row cols-2-1">
        <div className="panel chart-card">
          <div className="card-head"><div><h3>分类库存与阅读消化率</h3><p>哪类书买得最多？买回家又读了多少？</p></div></div>
          <div className="cat-digest-table">
            <div className="cdt-row cdt-head"><span>分类</span><span>在架</span><span>被读过</span><span>消化率</span></div>
            {data.categories.map((c) => (
              <div className="cdt-row" key={c.category}>
                <span><strong>{c.category}</strong></span>
                <span>{c.count}</span>
                <span>{c.read}</span>
                <span className="cdt-bar"><ProgressBar value={c.read_percent} thin color="var(--sage)" /><em>{c.read_percent}%</em></span>
              </div>
            ))}
          </div>
        </div>
        <div className="panel chart-card">
          <div className="card-head"><div><h3>出版年代分布</h3><p>书架上的书是什么年代出版的</p></div></div>
          <div className="decade-bars">
            {data.decades.map((d) => (
              <div className="dec-row" key={d.label}>
                <span>{d.label}</span>
                <div className="dec-bar-wrap"><i style={{ width: `${Math.max(d.count ? 4 : 0, (d.count / Math.max(1, data.categories.reduce((a, x) => a + x.count, 0))) * 100)}%` }} /></div>
                <strong>{d.count}</strong>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="panel chart-card">
        <div className="card-head"><div><h3>多维分类分布</h3><p>按风格体裁、适读年龄与自定义分类分别看藏书构成，点选可回到藏书页筛选</p></div></div>
        <div className="taxonomy-stats-grid">
          <div className="taxonomy-stat-col">
            <h4>风格 / 体裁</h4>
            {(data.genres || []).slice(0, 8).map((g) => (
              <button type="button" key={g.name} className="taxonomy-stat-row" onClick={() => navigate('books', { genre: g.name === '未标注' ? '' : g.name })}>
                <span>{g.name}</span><em>{g.count} 本 · 读过 {g.read}</em>
              </button>
            ))}
            {!(data.genres || []).length && <p className="muted-note">还没有标注风格</p>}
          </div>
          <div className="taxonomy-stat-col">
            <h4>适读年龄</h4>
            {(data.ageBands || []).slice(0, 8).map((a) => (
              <div className="taxonomy-stat-row" key={a.name}><span>{a.name}</span><em>{a.count} 本 · 读过 {a.read}</em></div>
            ))}
          </div>
          <div className="taxonomy-stat-col">
            <h4>自定义分类</h4>
            {(data.customCategories || []).slice(0, 10).map((c) => (
              <div className="taxonomy-stat-row" key={c.id}><span><i style={{ background: c.color }} />{c.name}</span><em>{c.count} 本 · 读过 {c.read}</em></div>
            ))}
            {!(data.customCategories || []).length && <p className="muted-note">还没有使用自定义分类</p>}
          </div>
        </div>
      </section>

      <section className="analytics-row cols-2-1">
        <div className="panel chart-card">
          <div className="card-head"><div><h3>书籍档案完整度</h3><p>填全出版日期、字数、购置信息，分析与盘点才会更准</p></div></div>
          <div className="completeness-list">
            {data.completeness.map((f) => (
              <div className="comp-row" key={f.key}>
                <div className="comp-info"><span>{f.label}</span><em>{f.filled}/{f.total}（{f.percent}%）</em></div>
                <ProgressBar value={f.percent} thin color={f.percent >= 90 ? 'var(--sage)' : 'var(--gold)'} />
              </div>
            ))}
          </div>
          <div className="comp-quick-links no-print">
            <button type="button" className="link-btn" onClick={() => goMissing('word_count')}>补字数<ArrowUpRight size={13} /></button>
            <button type="button" className="link-btn" onClick={() => goMissing('purchase')}>补购置档案<ArrowUpRight size={13} /></button>
            <button type="button" className="link-btn" onClick={() => goMissing('published')}>补出版信息<ArrowUpRight size={13} /></button>
          </div>
        </div>
        <div className="panel chart-card">
          <div className="card-head"><div><h3>适龄匹配与压箱底的书</h3><p>对照家人年龄看书房储备，找出买得最久还没拆封读的书</p></div></div>
          <div className="agefit-list">
            {data.ageFit.map((a) => (
              <div className="agefit-row" key={a.id}>
                <span className="agefit-name">{a.emoji || ''} {a.name}{a.age != null ? `（${a.age} 岁）` : ''}</span>
                {a.age != null && a.taggedTotal > 0 ? (
                  <strong>适配 <em>{a.fitCount}</em> / {a.taggedTotal} 本适龄标注书</strong>
                ) : <span className="muted-note">{a.age == null ? '未填出生年份' : '暂未给书目标注适读年龄'}</span>}
              </div>
            ))}
          </div>
          <h4 className="sub-list-title">买得最久、还没读的书</h4>
          {data.oldestUnread.length === 0 ? <p className="muted-note"><CheckCircle2 size={14} /> 藏书都已经被翻开过，没有“买了没读”的积压。</p> : (
            <div className="oldest-unread-list">
              {data.oldestUnread.slice(0, 5).map((b) => (
                <button type="button" key={b.id} className="ou-row" onClick={() => navigate('book', { id: b.id })}>
                  <BookCover book={{ title: b.title, authors: b.authors, cover_endpoint: b.cover_endpoint }} />
                  <div><strong>{b.title}</strong><span>{b.purchase_date ? `购于 ${b.purchase_date}` : '未记购买日期'}{b.purchase_channel ? ` · ${b.purchase_channel}` : ''}</span></div>
                  <em>{b.purchase_price != null ? formatMoney(b.purchase_price) : ''}</em>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
