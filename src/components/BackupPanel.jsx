import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Download, History, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { ConfirmModal, SectionHead, Spinner, Tag } from './ui.jsx';
import { BACKUP_KIND_LABEL } from '../utils.js';

const KIND_TONE = { auto: 'green', before: 'gold', manual: 'muted' };

export default function BackupPanel({ toast, onRestored }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(null); // {type:'restore'|'delete', name}

  const load = useCallback(async () => {
    try { setStatus(await api('/backups')); } catch (err) { toast?.(err.message || '读取备份状态失败', 'error'); }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const toggleEnabled = async () => {
    if (!status) return;
    setBusy('toggle');
    try {
      setStatus(await api('/backups/settings', { method: 'PUT', body: { enabled: !status.enabled } }));
      toast?.(!status.enabled ? '已开启及时自动备份' : '已暂停自动备份（高危操作保护快照仍会保留）', 'success');
    } catch (err) { toast?.(err.message || '设置失败', 'error'); } finally { setBusy(''); }
  };

  const changeKeep = async (keep) => {
    setBusy('keep');
    try {
      setStatus(await api('/backups/settings', { method: 'PUT', body: { keep: Number(keep) } }));
      toast?.(`自动备份保留份数已设为 ${keep}`, 'success');
    } catch (err) { toast?.(err.message || '设置失败', 'error'); } finally { setBusy(''); }
  };

  const runNow = async () => {
    setBusy('run');
    try {
      const res = await api('/backups/run', { method: 'POST', body: { reason: '手动立即备份' } });
      toast?.(`已生成备份 ${res.name}`, 'success');
      await load();
    } catch (err) { toast?.(err.message || '备份失败', 'error'); } finally { setBusy(''); }
  };

  const doConfirm = async () => {
    if (!confirm) return;
    setBusy('confirm');
    try {
      if (confirm.type === 'restore') {
        const res = await api(`/backups/${encodeURIComponent(confirm.name)}/restore`, { method: 'POST', body: {} });
        toast?.(`已恢复保护快照：${res.books} 本书、${res.readers} 位家人`, 'success');
        onRestored?.();
      } else {
        await api(`/backups/${encodeURIComponent(confirm.name)}`, { method: 'DELETE' });
        toast?.('已删除该备份文件', 'success');
      }
      setConfirm(null);
      await load();
    } catch (err) { toast?.(err.message || '操作失败', 'error'); } finally { setBusy(''); }
  };

  const downloadBackup = async (name) => {
    try {
      const res = await fetch(`/api/backups/${encodeURIComponent(name)}/download`);
      if (!res.ok) throw new Error('下载失败');
      const blob = await res.blob();
      const a = document.createElement('a');
      const url = URL.createObjectURL(blob);
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 8000);
    } catch (err) { toast?.(err.message || '下载失败', 'error'); }
  };

  if (!status) return null;
  const backups = status.backups || [];

  return (
    <section className="panel settings-card">
      <SectionHead title="及时自动备份与数据安全" subtitle="每次改动后自动留存快照，删除或覆盖前先保存保护副本" />
      <div className="backup-controls">
        <div className="backup-toggle-row">
          <span className="sa-icon tone-green"><ShieldCheck size={20} /></span>
          <div>
            <strong>{status.enabled ? '自动备份已开启' : '自动备份已暂停'}</strong>
            <p>数据每次更新后会自动写一份完整快照到 <code>backups</code> 文件夹；即使误删，也能从保护快照一键找回。</p>
          </div>
          <button type="button" className={`btn btn-sm ${status.enabled ? 'btn-outline' : 'btn-primary'}`} onClick={toggleEnabled} disabled={Boolean(busy)}>
            {busy === 'toggle' ? <Spinner size={14} /> : status.enabled ? '暂停' : '开启'}
          </button>
        </div>
        <div className="backup-meta-row">
          <label className="backup-keep"><span>自动备份保留</span>
            <select className="input select" value={status.keep} onChange={(e) => changeKeep(e.target.value)} disabled={Boolean(busy)}>
              {[10, 20, 30, 50, 100, 200].map((n) => <option key={n} value={n}>最近 {n} 份</option>)}
            </select>
          </label>
          <span className="backup-last"><Clock size={14} />{status.lastAutoBackup ? `上次自动备份：${String(status.lastAutoBackup).replace('T', ' ').slice(0, 19)}` : '还没有自动备份记录'}</span>
          <button type="button" className="btn btn-outline btn-sm" onClick={runNow} disabled={Boolean(busy)}>{busy === 'run' ? <Spinner size={14} /> : <History size={14} />}立即备份</button>
        </div>
      </div>

      <div className="backup-list">
        <div className="taxonomy-list-head"><strong>本地备份记录</strong><span>自动 {status.autoCount} · 保护 {status.beforeCount} · 手动 {status.manualCount}</span></div>
        {backups.length === 0 ? <p className="muted-note">暂无备份，添加或修改任意记录后会自动生成。</p> : (
          <div className="taxonomy-items">
            {backups.slice(0, 20).map((b) => (
              <div className="taxonomy-item" key={b.name}>
                <Tag tone={KIND_TONE[b.kind] || 'muted'}>{BACKUP_KIND_LABEL[b.kind] || b.kind}</Tag>
                <div className="taxonomy-item-main">
                  <strong>{b.createdAt}</strong>
                  <span className="taxonomy-item-desc">{b.name} · {(b.size / 1024).toFixed(1)} KB</span>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => downloadBackup(b.name)} title="下载该文件"><Download size={14} /></button>
                {b.kind === 'before' && <button type="button" className="btn btn-outline btn-sm" onClick={() => setConfirm({ type: 'restore', name: b.name })}><RotateCcw size={13} />恢复</button>}
                <button type="button" className="icon-btn danger-text" onClick={() => setConfirm({ type: 'delete', name: b.name })} aria-label="删除备份"><Trash2 size={14} /></button>
              </div>
            ))}
          </div>
        )}
        <p className="settings-hint"><CheckCircle2 size={14} />备份文件保存在数据目录的 backups 文件夹里，全部在本机，不经过网络。删除书、清空数据或从外部备份恢复前，都会先自动留存一份保护快照。</p>
      </div>

      <ConfirmModal
        open={Boolean(confirm)}
        onClose={() => { if (!busy) setConfirm(null); }}
        onConfirm={doConfirm}
        title={confirm?.type === 'restore' ? '用这份保护快照恢复？' : '删除这份备份？'}
        message={confirm ? confirm.type === 'restore'
          ? `将用 ${confirm.name} 替换当前全部数据。恢复前系统会再为当前状态保存一份保护快照，避免误操作。`
          : `将永久删除 ${confirm.name}，删除后无法找回。` : ''}
        confirmLabel={confirm?.type === 'restore' ? '确认恢复' : '确认删除'}
        danger
        busy={busy === 'confirm'}
      />
    </section>
  );
}
