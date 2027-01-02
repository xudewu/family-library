import React, { useEffect, useState } from 'react';
import { BarChart3, BookOpen, Clock, Flame, NotebookPen, Pencil, Plus, Target, Trash2, Users, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';
import { Avatar, BookCover, ConfirmModal, EmptyState, ProgressBar } from '../components/ui.jsx';
import ReaderModal from '../components/ReaderModal.jsx';
import { formatHours, formatMinutes, currentYear } from '../utils.js';

export default function Readers({ readers, navigate, bump, toast, dataVersion, onLog }) {
  const [modal, setModal] = useState({ open: false, reader: null });
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // 让页面在数据变化时刷新 reader 引用
  useEffect(() => { /* readers 来自 App 的 overview，bump 后自动更新 */ }, [dataVersion, readers]);

  const remove = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api(`/readers/${toDelete.id}`, { method: 'DELETE' });
      toast?.(`${toDelete.name} 已从家庭中移除`, 'success');
      setToDelete(null);
      bump?.();
    } catch (err) { toast?.(err.message || '删除失败', 'error'); } finally { setDeleting(false); }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <span className="eyebrow">一家人</span>
          <h1>家庭成员</h1>
          <p>每位家人都有自己的阅读记录、笔记和年度目标；点开一张卡片，就能看见属于 TA 的阅读规律。</p>
        </div>
        <div className="page-head-actions">
          <button type="button" className="btn btn-primary" onClick={() => setModal({ open: true, reader: null })}><Plus size={17} />添加家人</button>
        </div>
      </header>

      {readers.length === 0 ? (
        <EmptyState icon={Users} title="还没有家庭成员" text="添加第一位读者，就可以开始记录阅读了。">
          <button type="button" className="btn btn-primary" onClick={() => setModal({ open: true, reader: null })}><Plus size={16} />添加家人</button>
        </EmptyState>
      ) : (
        <div className="reader-grid">
          {readers.map((r) => (
            <article className="reader-card" key={r.id} style={{ '--reader-color': r.color }}>
              <span className="reader-accent" />
              <div className="reader-card-head">
                <div className="reader-card-id">
                  <Avatar reader={r} size={58} showRing />
                  <div>
                    <h3>{r.name}<em>{r.relation || '家庭成员'}</em></h3>
                    <p>{r.birth_year ? `${currentYear() - r.birth_year} 岁 · ` : ''}加入于 {String(r.created_at || '').slice(0, 10)}</p>
                  </div>
                </div>
                <div className="reader-goal-mini">
                  <div className="goal-label"><Target size={14} />{currentYear()} 阅读目标</div>
                  <div className="goal-nums"><strong>{r.stats.finishedThisYear}</strong><span>/ {r.yearly_goal || 0} 本</span></div>
                  <ProgressBar value={r.goal?.percent || 0} color={r.color} thin />
                </div>
              </div>

              <div className="reader-stats">
                <div><span className="rs-icon tone-clay"><CheckCircle2 size={17} /></span><strong>{r.stats.finishedTotal}<small>本</small></strong><em>读完（次）</em></div>
                <div><span className="rs-icon tone-green"><Clock size={17} /></span><strong>{formatHours(r.stats.totalMinutes)}<small>h</small></strong><em>累计阅读</em></div>
                <div><span className="rs-icon tone-gold"><Flame size={17} /></span><strong>{r.stats.currentStreak}<small>天</small></strong><em>连续阅读</em></div>
                <div><span className="rs-icon tone-blue"><NotebookPen size={17} /></span><strong>{r.stats.notesCount}<small>篇</small></strong><em>阅读笔记</em></div>
              </div>

              <div className="reader-active">
                <div className="reader-active-head"><span>正在读</span><em>{r.stats.activeCount ? `${r.stats.activeCount} 本` : '暂无'}</em></div>
                {r.stats.activeCount === 0 ? (
                  <p className="reader-active-empty">还没有正在阅读的书。去藏书里为 {r.name} 挑一本吧。</p>
                ) : (
                  r.active.slice(0, 2).map((rd) => (
                    <div className="reader-active-row" key={rd.id}>
                      <button type="button" className="rar-cover" onClick={() => navigate('book', { id: rd.book.id })}><BookCover book={rd.book} /></button>
                      <div className="rar-info">
                        <button type="button" className="rar-title" onClick={() => navigate('book', { id: rd.book.id })}>{rd.book.title}</button>
                        <div className="rar-progress"><ProgressBar value={rd.progress} color={r.color} thin /><span>{Math.round(rd.progress)}%</span></div>
                      </div>
                      <button type="button" className="btn btn-soft btn-xs" onClick={() => onLog({ reading: rd })}><Plus size={13} />记录</button>
                    </div>
                  ))
                )}
              </div>

              <div className="reader-card-links">
                <button type="button" className="link-btn" onClick={() => navigate('journey', { readerId: r.id })}>阅读成长历程{r.birth_year ? `（${new Date().getFullYear() - r.birth_year}岁）` : ''} →</button>
                <button type="button" className="link-btn" onClick={() => navigate('plans', { readerId: r.id })}>TA 的读书计划 →</button>
              </div>
              <div className="reader-card-foot">
                <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('analytics', { readerId: r.id })}><BarChart3 size={15} />查看阅读分析</button>
                <div className="reader-foot-icons">
                  <button type="button" className="icon-btn soft" onClick={() => setModal({ open: true, reader: r })} title="编辑读者" aria-label="编辑读者"><Pencil size={16} /></button>
                  <button type="button" className="icon-btn soft danger" onClick={() => setToDelete(r)} title="移除读者" aria-label="移除读者"><Trash2 size={16} /></button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <ReaderModal
        open={modal.open}
        reader={modal.reader}
        onClose={() => setModal({ open: false, reader: null })}
        onSaved={() => bump?.()}
        toast={toast}
      />

      <ConfirmModal
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        onConfirm={remove}
        title={`移除 ${toDelete?.name || ''}？`}
        message={toDelete ? `${toDelete.name} 的 ${toDelete.stats.readingsTotal} 次阅读记录、${toDelete.stats.totalSessions} 次阅读场次和所有笔记都会一并删除，且无法恢复。` : ''}
        confirmLabel="确认移除"
        danger
        busy={deleting}
      />
    </div>
  );
}
