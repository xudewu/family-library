import React, { useEffect, useState } from 'react';
import { LayoutGrid, List, Plus, Search, SlidersHorizontal, Upload, X, Library, ScanBarcode, Heart } from 'lucide-react';
import { api, qs } from '../api.js';
import { Avatar, BookCover, EmptyState, LoadingBlock, StatusBadge } from '../components/ui.jsx';
import { formatMinutes, formatMoney, formatWordCount } from '../utils.js';

const STATUS_TABS = [
  { key: 'all', label: '全部' },
  { key: 'reading', label: '在读' },
  { key: 'paused', label: '暂停' },
  { key: 'finished', label: '已读完' },
  { key: 'unread', label: '未读' },
];

const SHELF_TABS = [
  { key: 'owned', label: '在架藏书', countKey: 'owned' },
  { key: 'wishlist', label: '想读清单', countKey: 'wishlist' },
  { key: 'archived', label: '已归档', countKey: 'archived' },
  { key: 'all', label: '全部书目', countKey: null },
];

export default function Books({ readers, navigate, onAdd, initialQuery = '', initialMissing = '', initialShelfState = 'owned', initialGenre = '', dataVersion }) {
  const [query, setQuery] = useState(initialQuery);
  const [shelfTab, setShelfTab] = useState(initialShelfState || 'owned');
  const [status, setStatus] = useState('all');
  const [category, setCategory] = useState('');
  const [genre, setGenre] = useState(initialGenre || '');
  const [ageBand, setAgeBand] = useState('');
  const [customCategory, setCustomCategory] = useState('');
  const [customField, setCustomField] = useState('');
  const [customFieldValue, setCustomFieldValue] = useState('');
  const [readerId, setReaderId] = useState('');
  const [channel, setChannel] = useState('');
  const [missing, setMissing] = useState(initialMissing || '');
  const [sort, setSort] = useState('recent');
  const [viewMode, setViewMode] = useState('grid');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => { setQuery(initialQuery || ''); }, [initialQuery]);
  useEffect(() => { if (initialMissing) setMissing(initialMissing); }, [initialMissing]);
  useEffect(() => { if (initialShelfState) setShelfTab(initialShelfState); }, [initialShelfState]);
  useEffect(() => { if (initialGenre !== undefined) setGenre(initialGenre || ''); }, [initialGenre]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = setTimeout(() => {
      api(`/books${qs({ query: query.trim(), shelfState: shelfTab, status, category, genre, ageBand, customCategory, customField, customFieldValue, readerId, channel, missing, sort })}`)
        .then((res) => { if (alive) { setData(res); setError(''); } })
        .catch((err) => { if (alive) setError(err.message); })
        .finally(() => { if (alive) setLoading(false); });
    }, 180);
    return () => { alive = false; clearTimeout(t); };
  }, [query, shelfTab, status, category, genre, ageBand, customCategory, customField, customFieldValue, readerId, channel, missing, sort, dataVersion]);

  const items = data?.items || [];
  const facets = data?.facets || { categories: [], genres: [], customCategories: [], customFields: [], locations: [], tags: [], channels: [], shelfCounts: {} };
  const sc = facets.shelfCounts || {};
  const [taxonomy, setTaxonomy] = useState({ ageBands: [] });
  useEffect(() => { api('/taxonomy').then(setTaxonomy).catch(() => {}); }, []);
  const hasFilter = query.trim() || status !== 'all' || category || genre || ageBand || customCategory || customField || readerId || channel || missing || shelfTab !== 'owned';
  const clearFilters = () => { setQuery(''); setStatus('all'); setCategory(''); setGenre(''); setAgeBand(''); setCustomCategory(''); setCustomField(''); setCustomFieldValue(''); setReaderId(''); setChannel(''); setMissing(''); setShelfTab('owned'); };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">我的书房</span>
          <h1>藏书</h1>
          <p>{data ? `当前显示 ${data.total} 本 · 在架藏书 ${sc.owned ?? 0} 种、想读清单 ${sc.wishlist ?? 0} 本` : '正在整理书架…'}</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-ghost" onClick={() => onAdd({ defaultShelfState: 'wishlist', defaultTab: 'manual' })}><Heart size={16} />记一本想读书</button>
          <button type="button" className="btn btn-outline" onClick={() => navigate('settings', { focus: 'import' })}><Upload size={16} />导入藏书</button>
          <button type="button" className="btn btn-primary" onClick={() => onAdd()}><Plus size={17} />添加图书</button>
        </div>
      </header>

      <div className="shelf-tabs-bar">
        {SHELF_TABS.map((t) => (
          <button type="button" key={t.key} className={shelfTab === t.key ? 'active' : ''} onClick={() => setShelfTab(t.key)}>
            {t.label}{t.countKey && <em>{sc[t.countKey] ?? 0}</em>}
          </button>
        ))}
      </div>

      <div className="filter-bar">
        <div className="filter-search">
          <Search size={17} />
          <input placeholder="搜索书名、作者、出版社、ISBN、购买渠道或标签…" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="clear-input" onClick={() => setQuery('')} aria-label="清空搜索"><X size={15} /></button>}
        </div>
        <div className="status-tabs">
          {STATUS_TABS.map((t) => (
            <button type="button" key={t.key} className={status === t.key ? 'active' : ''} onClick={() => setStatus(t.key)}>{t.label}</button>
          ))}
        </div>
        <div className="filter-selects wrap-selects">
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="按细分类筛选">
            <option value="">全部分类</option>
            {facets.categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={genre} onChange={(e) => setGenre(e.target.value)} aria-label="按风格体裁筛选">
            <option value="">全部风格</option>
            {(facets.genres || []).map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <select value={ageBand} onChange={(e) => setAgeBand(e.target.value)} aria-label="按适读年龄筛选">
            <option value="">全部适龄</option>
            {(taxonomy.ageBands || []).map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
          </select>
          <select value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} aria-label="按自定义分类筛选">
            <option value="">全部自定义分类</option>
            {(facets.customCategories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {(facets.customFields || []).length > 0 && (
            <div className="custom-field-filter">
              <select value={customField} onChange={(e) => { setCustomField(e.target.value); setCustomFieldValue(''); }} aria-label="按自定义字段筛选">
                <option value="">自定义字段…</option>
                {(facets.customFields || []).map((f) => <option key={f.id} value={f.name}>{f.label || f.name}</option>)}
              </select>
              {customField && <input className="input" value={customFieldValue} onChange={(e) => setCustomFieldValue(e.target.value)} placeholder="筛选值" />}
            </div>
          )}
          <select value={readerId} onChange={(e) => setReaderId(e.target.value)} aria-label="按读者筛选">
            <option value="">全部读者</option>
            {readers.map((r) => <option key={r.id} value={r.id}>{r.name} 读过的</option>)}
          </select>
          <select value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="按购买渠道筛选">
            <option value="">全部购买渠道</option>
            {(facets.channels || []).map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={missing} onChange={(e) => setMissing(e.target.value)} aria-label="筛选待补档案">
            <option value="">不限资料完整度</option>
            <option value="purchase">缺购买档案（价格/日期/渠道）</option>
            <option value="word_count">缺字数</option>
            <option value="published">缺出版社或出版日期</option>
            <option value="pages">缺页数</option>
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="排序方式">
            <option value="recent">最近添加</option>
            <option value="purchase_date">最近购买</option>
            <option value="purchase_price">实付价格最高</option>
            <option value="word_count">字数最多</option>
            <option value="reads">阅读次数最多</option>
            <option value="minutes">阅读时长最长</option>
            <option value="title">按书名</option>
            <option value="author">按作者</option>
            <option value="published">按出版时间</option>
          </select>
          <div className="view-toggle">
            <button type="button" className={viewMode === 'grid' ? 'active' : ''} onClick={() => setViewMode('grid')} aria-label="网格视图"><LayoutGrid size={17} /></button>
            <button type="button" className={viewMode === 'list' ? 'active' : ''} onClick={() => setViewMode('list')} aria-label="列表视图"><List size={17} /></button>
          </div>
        </div>
      </div>

      {hasFilter && (
        <div className="filter-active">
          <SlidersHorizontal size={14} />
          <span>已应用筛选，共 {items.length} 本</span>
          <button type="button" className="link-btn" onClick={clearFilters}>清除筛选</button>
        </div>
      )}

      {error && <div className="inline-alert error"><span>{error}</span></div>}

      {loading && !data ? <LoadingBlock /> : items.length === 0 ? (
        <EmptyState
          icon={hasFilter ? Search : Library}
          title={hasFilter ? '没有找到符合条件的书' : (shelfTab === 'wishlist' ? '想读清单还是空的' : '书架还空着')}
          text={hasFilter ? '换个关键词或清除筛选条件试试。' : (shelfTab === 'wishlist' ? '看到好书推荐先记下来，买回家再转成在架藏书。' : '扫码、搜索或手动录入，把家里的书一本本请上书架。')}
        >
          {hasFilter ? <button type="button" className="btn btn-outline" onClick={clearFilters}>清除筛选</button> : (
            <>
              <button type="button" className="btn btn-primary" onClick={() => onAdd()}><ScanBarcode size={16} />添加第一本书</button>
              <button type="button" className="btn btn-ghost" onClick={() => navigate('settings')}>导入 CSV 书目</button>
            </>
          )}
        </EmptyState>
      ) : viewMode === 'grid' ? (
        <div className={`book-grid ${loading ? 'is-loading' : ''}`}>
          {items.map((b) => (
            <button type="button" className="book-card" key={b.id} onClick={() => navigate('book', { id: b.id })}>
              <div className="book-card-cover">
                <BookCover book={b} />
                {b.shelf_state === 'wishlist' && <span className="book-read-badge wish-badge">想读</span>}
                {b.shelf_state !== 'wishlist' && b.reading_count > 0 && <span className="book-read-badge">读过 {b.reading_count} 次</span>}
                {b.status === 'reading' && <span className="book-status-dot" title="有人正在读" />}
              </div>
              <div className="book-card-info">
                <strong className="book-card-title">{b.title}</strong>
                <span className="book-card-author">{b.authors || '作者未知'}</span>
                <em className="book-card-pub">{[b.publisher, (b.published_date || '').slice(0, 4)].filter(Boolean).join(' · ') || '出版信息待补充'}</em>
                <div className="book-card-purchase-line">
                  {b.purchase_price != null ? <span>实付 {formatMoney(b.purchase_price, b.currency)}</span> : <span className="muted-text">未记实付</span>}
                  {b.purchase_channel && <em> · {b.purchase_channel}</em>}
                  {b.word_count ? <em> · {formatWordCount(b.word_count)}</em> : null}
                </div>
                <div className="book-card-meta">
                  <span className="mini-tag">{b.category || '未分类'}</span>
                  {b.genre && <span className="mini-tag soft">{b.genre}</span>}
                  {(b.custom_categories || []).slice(0, 2).map((c) => <span key={c.id} className="mini-tag" style={{ borderColor: c.color, color: c.color }}>{c.name}</span>)}
                  {b.total_minutes > 0 && <span className="mini-muted">{formatMinutes(b.total_minutes)}</span>}
                  <span className="book-card-avatars">
                    {(b.active_readers.length ? b.active_readers : b.readers).slice(0, 3).map((r) => <Avatar key={r.id} reader={r} size={22} />)}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className={`book-table-wrap ${loading ? 'is-loading' : ''}`}>
          <table className="book-table">
            <thead>
              <tr><th>书名</th><th>作者</th><th>出版信息</th><th>购置档案</th><th>字数</th><th>阅读</th><th>状态</th></tr>
            </thead>
            <tbody>
              {items.map((b) => (
                <tr key={b.id} onClick={() => navigate('book', { id: b.id })}>
                  <td><div className="table-book"><BookCover book={b} className="table-cover" /><div><strong>{b.title}</strong><span>{b.location || '未设位置'}</span></div></div></td>
                  <td>{b.authors || '—'}</td>
                  <td>{b.publisher || '—'}<span className="table-sub">{b.published_date || ''}{b.pages ? ` · ${b.pages}页` : ''}</span></td>
                  <td>
                    {b.purchase_price != null ? formatMoney(b.purchase_price, b.currency) : <span className="muted">未记实付</span>}
                    <span className="table-sub">{[b.purchase_channel, b.purchase_date].filter(Boolean).join(' · ') || '购买信息未填'}</span>
                  </td>
                  <td>{formatWordCount(b.word_count) || '—'}</td>
                  <td><strong>{b.reading_count}</strong> 次<span className="table-sub">{b.total_minutes ? formatMinutes(b.total_minutes) : ''}</span></td>
                  <td><StatusBadge status={b.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
