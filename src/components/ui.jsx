import React, { useEffect, useState } from 'react';
import { X, Star, Loader2, CheckCircle2, AlertCircle, Clock, WifiOff, SearchX, MinusCircle } from 'lucide-react';
import { STATUS_LABEL } from '../utils.js';

export function Spinner({ size = 18, className = '' }) {
  return <Loader2 size={size} className={`spin ${className}`} />;
}

export function Avatar({ reader, size = 34, className = '', showRing = false }) {
  if (!reader) return null;
  const color = reader.color || '#B4532A';
  const emoji = (reader.emoji || '').trim();
  const style = emoji
    ? { width: size, height: size, fontSize: Math.round(size * 0.52), background: `${color}1f`, borderColor: `${color}55`, color }
    : { width: size, height: size, fontSize: Math.round(size * 0.42), background: color, borderColor: color, color: '#fff' };
  return (
    <span
      className={`avatar ${showRing ? 'avatar-ring' : ''} ${className}`}
      style={style}
      title={reader.name}
      aria-label={reader.name}
    >
      {emoji || String(reader.name || '?').slice(0, 1)}
    </span>
  );
}

const FALLBACK_PALETTES = [
  ['#8a3d2b', '#4a1d13', '#f8ead2'],
  ['#2a5a4d', '#123128', '#f4ecd8'],
  ['#294469', '#122038', '#eff3f8'],
  ['#b66f33', '#6f3a1c', '#fff3df'],
  ['#51406b', '#281d3a', '#f7eff8'],
  ['#5e6645', '#2f3522', '#faf3e2'],
];

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < String(s).length; i += 1) h = (h * 31 + String(s).charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function BookCover({ book, src, className = '', alt, showTitleFallback = true }) {
  const [failed, setFailed] = useState(false);
  const realSrc = src || book?.cover_endpoint || '';
  useEffect(() => { setFailed(false); }, [realSrc]);
  const title = book?.title || alt || '未命名';
  const authors = book?.authors || '';
  if (realSrc && !failed) {
    return (
      <div className={`book-cover ${className}`}>
        <img src={realSrc} alt={title} loading="lazy" draggable={false} onError={() => setFailed(true)} />
      </div>
    );
  }
  const [c1, c2, ink] = FALLBACK_PALETTES[hashStr(`${title}|${authors}`) % FALLBACK_PALETTES.length];
  return (
    <div className={`book-cover book-cover-fallback ${className}`} style={{ background: `linear-gradient(145deg, ${c1}, ${c2})`, color: ink }} aria-label={title}>
      <span className="bcf-spine" />
      <span className="bcf-mark" />
      <span className="bcf-title">{showTitleFallback ? title : ''}</span>
      {showTitleFallback && <span className="bcf-author">{authors}</span>}
    </div>
  );
}

export function ProgressBar({ value, color = 'var(--accent)', thin = false, className = '' }) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className={`progress ${thin ? 'progress-thin' : ''} ${className}`} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin="0" aria-valuemax="100">
      <span style={{ width: `${v}%`, background: color }} />
    </div>
  );
}

export function StatusBadge({ status }) {
  const map = {
    reading: { cls: 'badge-reading', dot: '●' },
    finished: { cls: 'badge-finished', dot: '✓' },
    paused: { cls: 'badge-paused', dot: '❙❙' },
    unread: { cls: 'badge-unread', dot: '○' },
    abandoned: { cls: 'badge-abandoned', dot: '×' },
  };
  const m = map[status] || map.unread;
  return <span className={`badge ${m.cls}`}>{STATUS_LABEL[status] || status}</span>;
}

export function Stars({ value = 0, onChange, size = 16, className = '' }) {
  const v = Number(value) || 0;
  return (
    <span className={`stars ${className}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        onChange
          ? <button type="button" key={n} className={`star-btn ${n <= v ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); onChange(n === v ? null : n); }} aria-label={`${n} 星`}><Star size={size} fill={n <= v ? 'currentColor' : 'none'} /></button>
          : <Star key={n} size={size} className={n <= v ? 'star on' : 'star'} fill={n <= v ? 'currentColor' : 'none'} />
      ))}
    </span>
  );
}

export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md', headerExtra, bodyClass = '' }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal modal-${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div className="modal-head-text">
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {headerExtra}
          <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="关闭"><X size={19} /></button>
        </div>
        <div className={`modal-body ${bodyClass}`}>{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmModal({ open, onClose, onConfirm, title, message, confirmLabel = '确认', cancelLabel = '取消', danger = false, busy = false, confirmDisabled = false, children }) {
  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={title}
      size="sm"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>{cancelLabel}</button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy || confirmDisabled}>
            {busy && <Spinner size={15} />}{confirmLabel}
          </button>
        </>
      )}
    >
      <div className="confirm-body">
        {danger && <div className="confirm-icon"><AlertCircle size={22} /></div>}
        <div>{typeof message === 'string' ? <p>{message}</p> : message}{children}</div>
      </div>
    </Modal>
  );
}

export function EmptyState({ icon: Icon, title, text, children, compact = false }) {
  return (
    <div className={`empty ${compact ? 'empty-compact' : ''}`}>
      {Icon && <div className="empty-icon"><Icon size={26} /></div>}
      <h4>{title}</h4>
      {text && <p>{text}</p>}
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}

export function ProviderPills({ providers = [] }) {
  const iconFor = (status) => {
    if (status === 'ok') return <CheckCircle2 size={13} />;
    if (status === 'timeout' || status === 'network') return <WifiOff size={13} />;
    if (status === 'notfound' || status === 'empty') return <SearchX size={13} />;
    if (status === 'quota' || status === 'http' || status === 'error' || status === 'parse') return <AlertCircle size={13} />;
    return <MinusCircle size={13} />;
  };
  const clsFor = (status) => (status === 'ok' ? 'ok' : ['timeout', 'network', 'quota', 'http', 'error', 'parse'].includes(status) ? 'bad' : 'neutral');
  return (
    <div className="provider-pills">
      {providers.map((p) => (
        <span key={p.id} className={`provider-pill ${clsFor(p.status)}`} title={p.message}>
          {iconFor(p.status)}{p.name || { douban: '豆瓣读书', neodb: 'NeoDB', openlibrary: 'Open Library', google: 'Google Books' }[p.id] || p.id}
          <em>{p.message}</em>
        </span>
      ))}
    </div>
  );
}

export function Tag({ children, tone = 'default' }) {
  return <span className={`tag tag-${tone}`}>{children}</span>;
}

export function Field({ label, hint, required, children, className = '' }) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">{label}{required && <i>*</i>}{hint && <em>{hint}</em>}</span>
      {children}
    </label>
  );
}

export function SectionHead({ title, subtitle, action }) {
  return (
    <div className="section-head">
      <div>
        <h3>{title}</h3>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function LoadingBlock({ text = '正在整理书架…' }) {
  return (
    <div className="loading-block">
      <Spinner size={24} />
      <span>{text}</span>
    </div>
  );
}

export function TimeAgo({ date }) {
  return <span className="time-ago"><Clock size={12} />{date}</span>;
}
