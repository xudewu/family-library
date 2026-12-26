import React from 'react';
import { Home, Library, BookOpen, NotebookPen, BarChart3, Users, Settings, Plus, ScanBarcode, CalendarClock, Milestone } from 'lucide-react';
import { Avatar } from './ui.jsx';

const NAV = [
  { key: 'home', label: '首页', icon: Home },
  { key: 'books', label: '藏书', icon: Library, badge: 'books' },
  { key: 'plans', label: '计划与书单', icon: CalendarClock, badge: 'plans' },
  { key: 'reading', label: '阅读记录', icon: BookOpen, badge: 'reading' },
  { key: 'notes', label: '阅读笔记', icon: NotebookPen, badge: 'notes' },
  { key: 'journey', label: '阅读历程', icon: Milestone },
  { key: 'analytics', label: '分析与复盘', icon: BarChart3 },
  { key: 'readers', label: '家庭成员', icon: Users },
];

export default function Sidebar({ route, overview, navigate, onAdd }) {
  const stats = overview?.stats || {};
  const badge = (key) => {
    if (key === 'books') return stats.books || 0;
    if (key === 'reading') return stats.readingNow || 0;
    if (key === 'notes') return stats.notesCount || 0;
    if (key === 'plans') return stats.overduePlanCount || 0;
    return null;
  };
  const activeKey = route.name === 'book' ? 'books' : route.name;
  return (
    <aside className="sidebar">
      <div className="sidebar-grain" />
      <button type="button" className="brand" onClick={() => navigate('home')}>
        <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
        <span className="brand-text">
          <strong>家藏书架</strong>
          <em>FAMILY SHELF</em>
        </span>
      </button>

      <button type="button" className="sidebar-add" onClick={onAdd}>
        <ScanBarcode size={18} />
        <span>添加图书</span>
        <Plus size={16} className="sidebar-add-plus" />
      </button>

      <nav className="nav">
        <span className="nav-label">我的书房</span>
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = activeKey === item.key;
          const b = badge(item.key);
          return (
            <button type="button" key={item.key} className={`nav-item ${active ? 'active' : ''}`} onClick={() => navigate(item.key)}>
              <Icon size={19} strokeWidth={active ? 2.3 : 1.9} />
              <span>{item.label}</span>
              {b != null && b > 0 && <em className={`nav-badge ${item.badge === 'plans' ? 'warn-badge' : ''}`}>{b}</em>}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-spacer" />

      <div className="sidebar-quote">
        <span>“</span>
        <p>读书，是随身携带的避难所。</p>
        <em>— 毛姆</em>
      </div>

      <div className="sidebar-foot">
        <div className="sidebar-family">
          <div className="family-avatars">
            {(overview?.readers || []).slice(0, 4).map((r) => <Avatar key={r.id} reader={r} size={26} />)}
            {(overview?.readers || []).length === 0 && <span className="family-empty">还没有家人</span>}
          </div>
          <strong>{overview?.familyName || '我们的家'}</strong>
          <span>本地书房 · 数据只在这台电脑</span>
        </div>
        <button type="button" className={`nav-item nav-settings ${activeKey === 'settings' ? 'active' : ''}`} onClick={() => navigate('settings')}>
          <Settings size={18} /><span>设置与数据</span>
        </button>
      </div>
    </aside>
  );
}
