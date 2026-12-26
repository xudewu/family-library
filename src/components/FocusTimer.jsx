import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Timer, Play, Pause, Square, ChevronUp, ChevronDown, X, Check } from 'lucide-react';
import { api } from '../api.js';
import { nowTime, todayStr, MODE_LABEL } from '../utils.js';

const STORAGE_KEY = 'fl_focus_timer_v2';

function loadSaved() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (raw && raw.active && raw.reading) return raw;
  } catch { /* ignore */ }
  return { active: false, paused: false, baseSec: 0, segmentStart: null, reading: null, mode: 'solo' };
}

/** 在任意页面一键开始计时某次阅读（自动收起旧计时或覆盖同一条） */
export function triggerTimerStart(reading, mode = 'solo') {
  window.dispatchEvent(new CustomEvent('fl:start-timer', { detail: { reading, mode } }));
}

export default function FocusTimer({ onLog, toast, dataVersion }) {
  const [state, setState] = useState(loadSaved);
  const [expanded, setExpanded] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [readings, setReadings] = useState([]);
  const [pickId, setPickId] = useState('');
  const [pickMode, setPickMode] = useState('solo');
  const [tick, setTick] = useState(0);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
  }, [state]);

  useEffect(() => {
    if (!state.active || state.paused) return undefined;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [state.active, state.paused]);

  const startWith = useCallback((reading, mode = 'solo') => {
    if (!reading) return;
    setState({ active: true, paused: false, baseSec: 0, segmentStart: Date.now(), reading, mode, startedClock: nowTime(), startedDate: todayStr() });
    setExpanded(false);
    setPickerOpen(false);
    toast?.(`开始为《${reading.book?.title}》计时，去专注阅读吧`, 'success');
  }, [toast]);

  useEffect(() => {
    const handler = (e) => { if (e.detail?.reading) startWith(e.detail.reading, e.detail.mode || 'solo'); };
    window.addEventListener('fl:start-timer', handler);
    return () => window.removeEventListener('fl:start-timer', handler);
  }, [startWith]);

  const openPicker = async () => {
    setPickerOpen((v) => !v);
    setExpanded(false);
    try {
      const res = await api('/readings');
      const list = (res.items || []).filter((r) => r.status === 'reading' || r.status === 'paused');
      setReadings(list.length ? list : (res.items || []));
      const first = list[0] || (res.items || [])[0];
      if (first) setPickId(String(first.id));
    } catch (err) { toast?.(err.message, 'error'); }
  };

  const togglePause = () => {
    setState((s) => {
      if (!s.active) return s;
      if (s.paused) return { ...s, paused: false, segmentStart: Date.now() };
      const extra = s.segmentStart ? Math.floor((Date.now() - s.segmentStart) / 1000) : 0;
      return { ...s, paused: true, baseSec: s.baseSec + extra, segmentStart: null };
    });
  };

  const elapsed = state.active
    ? state.baseSec + (!state.paused && state.segmentStart ? Math.floor((Date.now() - state.segmentStart) / 1000) : 0)
    : 0;
  void tick;

  const finish = () => {
    if (elapsed < 30) { toast?.('这次专注还不到 30 秒，再读一会儿或点「最小化」继续', 'info'); setExpanded(true); return; }
    const minutes = Math.max(1, Math.round(elapsed / 60));
    const { reading, mode, startedClock, startedDate } = state;
    setState({ active: false, paused: false, baseSec: 0, segmentStart: null, reading: null, mode: 'solo' });
    setExpanded(false);
    onLog?.({
      reading,
      initial: { minutes: Math.min(1440, minutes), startTime: startedClock || nowTime(), date: startedDate || todayStr(), mode: mode || 'solo' },
    });
  };

  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');

  return (
    <div className={`focus-timer no-print ${expanded ? 'is-open' : ''}`}>
      {pickerOpen && !state.active && (
        <div className="focus-card">
          <div className="focus-head">
            <strong><Timer size={15} />开始一段专注阅读</strong>
            <button type="button" className="icon-btn tiny" onClick={() => setPickerOpen(false)} aria-label="关闭"><X size={14} /></button>
          </div>
          {readings.length === 0 ? (
            <p className="muted-note">还没有正在阅读的书，先到藏书中点击「开始阅读」。</p>
          ) : (
            <>
              <label className="field-label">正在读哪本？</label>
              <select className="input select input-sm" value={pickId} onChange={(e) => setPickId(e.target.value)}>
                {readings.map((r) => <option key={r.id} value={r.id}>{r.reader?.name} · 《{r.book?.title}》</option>)}
              </select>
              <label className="field-label">阅读方式</label>
              <select className="input select input-sm" value={pickMode} onChange={(e) => setPickMode(e.target.value)}>
                {Object.entries(MODE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <button type="button" className="btn btn-primary btn-sm btn-block" onClick={() => startWith(readings.find((r) => String(r.id) === pickId), pickMode)}>
                <Play size={14} />开始计时
              </button>
            </>
          )}
        </div>
      )}

      {state.active && expanded && (
        <div className="focus-card running">
          <div className="focus-head">
            <strong><Timer size={15} />{state.paused ? '计时已暂停' : '正在专注阅读'}</strong>
            <button type="button" className="icon-btn tiny" onClick={() => setExpanded(false)} aria-label="收起"><ChevronDown size={15} /></button>
          </div>
          <p className="focus-book">《{state.reading?.book?.title}》</p>
          <p className="muted-note">{state.reading?.reader?.name} · {MODE_LABEL[state.mode] || '自主阅读'}</p>
          <div className="focus-big-time">{mm}:{ss}</div>
          <div className="focus-actions">
            <button type="button" className="btn btn-outline btn-sm" onClick={togglePause}>
              {state.paused ? <><Play size={14} />继续</> : <><Pause size={14} />暂停</>}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={finish}><Square size={13} />结束并记录</button>
          </div>
          <button type="button" className="link-btn danger small-link" onClick={() => { setState({ active: false, paused: false, baseSec: 0, segmentStart: null, reading: null, mode: 'solo' }); setExpanded(false); }}>
            <X size={12} />放弃本次计时（不记录）
          </button>
        </div>
      )}

      {state.active && !expanded && (
        <div className="focus-pill active-pill">
          <button type="button" className="focus-pill-main" onClick={() => setExpanded(true)}>
            <Timer size={16} className={state.paused ? '' : 'pulse-icon'} />
            <span className="focus-pill-title">{state.reading?.book?.title}</span>
            <strong>{mm}:{ss}</strong>
          </button>
          <button type="button" className="focus-pill-btn" onClick={togglePause} title={state.paused ? '继续' : '暂停'}>{state.paused ? <Play size={14} /> : <Pause size={14} />}</button>
          <button type="button" className="focus-pill-btn finish" onClick={finish} title="结束并记录"><Check size={15} /></button>
        </div>
      )}

      {!state.active && !pickerOpen && (
        <button type="button" className="focus-pill idle-pill" onClick={openPicker}><Timer size={16} /><span>专注计时</span><ChevronUp size={14} /></button>
      )}
      {!state.active && pickerOpen && (
        <button type="button" className="focus-pill idle-pill active-idle" onClick={openPicker}><ChevronDown size={16} /><span>收起计时器</span></button>
      )}
      {/* 引用 dataVersion 以便切换后刷新可选列表 */}
      <span style={{ display: 'none' }}>{dataVersion}</span>
    </div>
  );
}
