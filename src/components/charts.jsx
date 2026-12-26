import React, { useMemo, useState } from 'react';

function niceMax(v) {
  if (v <= 0) return 10;
  const exp = Math.floor(Math.log10(v));
  const base = 10 ** exp;
  const n = v / base;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return nice * base;
}

export function BarChart({ data = [], height = 240, color = '#B4532A', valueSuffix = '分钟', yFormat, xEvery, emptyText = '这段时间还没有数据' }) {
  const [hover, setHover] = useState(null);
  const W = 720;
  const H = height;
  const m = { l: 42, r: 12, t: 16, b: 30 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const maxVal = Math.max(...data.map((d) => d.value || 0), 0);
  const yMax = niceMax(maxVal);
  const ticks = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => yMax * t);
  const n = data.length || 1;
  const step = iw / n;
  const barW = Math.max(3, Math.min(34, step * 0.58));
  const every = xEvery || Math.max(1, Math.ceil(n / 7));
  const fmtY = yFormat || (maxVal < 240 ? ((v) => `${Math.round(v)}`) : ((v) => `${Math.round(v / 6) / 10}h`));
  const fmtTip = (v) => `${Math.round(v * 10) / 10} ${valueSuffix}`;

  if (!data.length || maxVal === 0) {
    return <div className="chart-empty" style={{ height }}>{emptyText}</div>;
  }
  return (
    <div className="bar-chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="柱状图">
        {ticks.map((t, i) => {
          const y = m.t + ih - (t / yMax) * ih;
          return (
            <g key={i}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke="#E9DFCF" strokeWidth="1" strokeDasharray={i === 0 ? '0' : '3 5'} />
              <text x={m.l - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#9A8B79">{fmtY(t)}</text>
            </g>
          );
        })}
        {data.map((d, i) => {
          const v = Math.max(0, d.value || 0);
          const h = (v / yMax) * ih;
          const x = m.l + step * i + (step - barW) / 2;
          const y = m.t + ih - h;
          const active = hover === i;
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={m.l + step * i} y={m.t} width={step} height={ih} fill="transparent" />
              {v > 0 && (
                <rect x={x} y={y} width={barW} height={Math.max(2, h)} rx={Math.min(5, barW / 2)} fill={active ? '#8F3E22' : (d.color || color)} opacity={d.muted ? 0.35 : 1} />
              )}
              {i % every === 0 && (
                <text x={m.l + step * i + step / 2} y={H - 9} textAnchor="middle" fontSize="11" fill="#8E7F6C">{d.label}</text>
              )}
            </g>
          );
        })}
      </svg>
      {hover != null && data[hover] && (
        <div className="chart-tip" style={{ left: `${Math.min(88, Math.max(8, ((m.l + step * hover + step / 2) / W) * 100))}%` }}>
          <strong>{data[hover].tipTitle || data[hover].label}</strong>
          <span>{fmtTip(data[hover].value)}{data[hover].sub ? ` · ${data[hover].sub}` : ''}</span>
        </div>
      )}
    </div>
  );
}

export const DONUT_COLORS = ['#B4532A', '#2F6B5E', '#C99A4B', '#3E6B8C', '#8A4B6B', '#7C9A83', '#A8764B', '#6C7A89'];

export function DonutChart({ items = [], total = 0, centerLabel = '总时长', centerSub = '' }) {
  const sum = total || items.reduce((a, b) => a + b.value, 0);
  const r = 52;
  const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="donut-wrap">
      <div className="donut-svg-wrap">
        <svg viewBox="0 0 140 140" width="168" height="168" role="img" aria-label="占比环形图">
          <circle cx="70" cy="70" r={r} fill="none" stroke="#EFE6D7" strokeWidth="16" />
          {sum > 0 && items.map((it, i) => {
            const frac = it.value / sum;
            const dash = frac * c;
            const offset = -acc * c;
            acc += frac;
            return (
              <circle
                key={it.label || it.category || i}
                cx="70" cy="70" r={r} fill="none"
                stroke={it.color || DONUT_COLORS[i % DONUT_COLORS.length]}
                strokeWidth="16"
                strokeDasharray={`${Math.max(0, dash - 2)} ${c - Math.max(0, dash - 2)}`}
                strokeDashoffset={offset}
                strokeLinecap="round"
                transform="rotate(-90 70 70)"
              />
            );
          })}
        </svg>
        <div className="donut-center">
          <strong>{centerLabel}</strong>
          <span>{centerSub}</span>
        </div>
      </div>
      <div className="donut-legend">
        {items.map((it, i) => (
          <div className="legend-row" key={it.label || it.category || i}>
            <i style={{ background: it.color || DONUT_COLORS[i % DONUT_COLORS.length] }} />
            <span className="legend-name">{it.label || it.category}</span>
            <span className="legend-val">{it.share != null ? `${it.share}%` : `${it.value}`}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Heatmap({ daily = [] }) {
  const data = useMemo(() => {
    const slice = daily.length > 140 ? daily.slice(-140) : daily;
    if (!slice.length) return { cells: [], max: 0 };
    const first = new Date(`${slice[0].date}T00:00:00`);
    const dow = (first.getDay() + 6) % 7; // Monday=0
    const cells = [];
    for (let i = 0; i < dow; i += 1) cells.push(null);
    for (const d of slice) cells.push(d);
    const max = Math.max(...slice.map((d) => d.minutes || 0), 1);
    return { cells, max, start: slice[0].date, end: slice[slice.length - 1].date };
  }, [daily]);
  const level = (v) => {
    if (!v) return 0;
    const r = v / data.max;
    if (r <= 0.25) return 1;
    if (r <= 0.5) return 2;
    if (r <= 0.75) return 3;
    return 4;
  };
  return (
    <div className="heatmap-wrap">
      <div className="heatmap-weekdays">
        {['一', '', '三', '', '五', '', '日'].map((d, i) => <span key={i}>{d}</span>)}
      </div>
      <div className="heatmap-scroll">
        <div className="heatmap-grid">
          {data.cells.map((d, i) => (
            d ? (
              <span
                key={d.date}
                className={`heat-cell heat-${level(d.minutes)}`}
                title={`${d.date} · ${d.minutes ? `${d.minutes} 分钟` : '没有阅读'}${d.sessions ? ` · ${d.sessions} 次` : ''}`}
              />
            ) : <span key={`empty-${i}`} className="heat-cell heat-empty" />
          ))}
        </div>
      </div>
      <div className="heatmap-legend">
        <span>{data.start ? `${data.start.slice(5).replace('-', '/')} – ${data.end.slice(5).replace('-', '/')}` : ''}</span>
        <span className="heat-legend-scale">少
          {[0, 1, 2, 3, 4].map((l) => <i key={l} className={`heat-cell heat-${l}`} />)}
          多
        </span>
      </div>
    </div>
  );
}

export function Ring({ percent = 0, size = 92, stroke = 8, color = '#B4532A', track = '#EBE1D1', children }) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${(p / 100) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="ring-center">{children}</div>
    </div>
  );
}
