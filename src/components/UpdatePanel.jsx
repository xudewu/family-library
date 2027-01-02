import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle, ArrowDownToLine, CheckCircle2, DownloadCloud, Info, RefreshCw, Settings2, ShieldCheck, Sparkles,
} from 'lucide-react';
import { SectionHead, Spinner, Tag } from './ui.jsx';

const MIRRORS = [
  { id: 'gh-proxy.org', label: 'gh-proxy.org' },
  { id: 'ghproxy.net', label: 'ghproxy.net' },
  { id: 'gh-proxy.com', label: 'gh-proxy.com' },
  { id: 'ghfast.top', label: 'ghfast.top' },
  { id: 'hub.gitmirror.com', label: 'hub.gitmirror.com' },
  { id: 'mirror.ghproxy.com', label: 'mirror.ghproxy.com' },
];

const CHANNELS = [
  { id: 'auto', label: '自动择优（推荐）' },
  { id: 'direct', label: '仅直连 GitHub' },
  { id: 'mirror', label: '指定加速镜像' },
  { id: 'custom', label: '自定义加速前缀' },
];

function sizeText(bytes) {
  if (!bytes || bytes <= 0) return '';
  return bytes >= 1024 * 1024 ? `${(bytes / 1048576).toFixed(1)} MB` : `${(bytes / 1024).toFixed(0)} KB`;
}

function speedText(bps) {
  if (!bps || bps <= 0) return '';
  return bps >= 1024 * 1024 ? `${(bps / 1048576).toFixed(1)} MB/s` : `${(bps / 1024).toFixed(0)} KB/s`;
}

export default function UpdatePanel({ currentVersion, toast }) {
  const fsApi = typeof window !== 'undefined' ? window.familyShelf : null;
  const desktop = Boolean(fsApi?.checkUpdate);
  const [state, setState] = useState(null);
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('');
  const busyRef = useRef('');
  const [installing, setInstalling] = useState(false);
  const [showNet, setShowNet] = useState(false);
  const setBusyBoth = (v) => { busyRef.current = v; setBusy(v); };

  const load = useCallback(async () => {
    if (!desktop) return;
    try {
      const [s, cfg] = await Promise.all([fsApi.getUpdateState(), fsApi.getUpdateSettings()]);
      setState(s);
      setSettings(cfg);
      setDraft({ ...cfg.net, autoCheck: cfg.autoCheck });
    } catch (_) { /* 桌面接口不可用时保持静默 */ }
  }, [desktop, fsApi]);

  useEffect(() => {
    load();
    if (!desktop) return undefined;
    const off = fsApi.onUpdateEvent?.((payload) => {
      if (payload?.state) setState(payload.state);
      if (payload?.type === 'installing') setInstalling(true);
      if (payload?.type === 'error' && payload.message && !busyRef.current) toast?.(payload.message, 'error');
    });
    return () => off?.();
  }, [load, desktop, fsApi, toast]);

  const check = async () => {
    if (!desktop) return;
    setBusyBoth('check');
    try {
      const target = await fsApi.checkUpdate();
      setState(await fsApi.getUpdateState());
      if (target?.hasUpdate) toast?.(`发现新版本 v${target.latestVersion}`, 'success');
      else toast?.('当前已是最新版本', 'success');
    } catch (err) { toast?.(err.message || '检查更新失败', 'error'); } finally { setBusyBoth(''); }
  };

  const oneClickUpdate = async () => {
    if (!desktop) return;
    setBusyBoth('update');
    try {
      let target = state?.target;
      if (!target) {
        target = await fsApi.checkUpdate();
        setState(await fsApi.getUpdateState());
      }
      if (!target?.hasUpdate) { toast?.('当前已是最新版本', 'info'); return; }
      await fsApi.downloadUpdate();
      setState(await fsApi.getUpdateState());
      toast?.('更新包校验通过，正在安装并重启…', 'success');
      await fsApi.installUpdate();
      setInstalling(true);
    } catch (err) {
      toast?.(err.message || '更新失败，旧版本仍可正常使用', 'error');
    } finally { setBusyBoth(''); }
  };

  const cancel = async () => {
    if (!desktop) return;
    try { await fsApi.cancelUpdate(); } catch (_) {}
  };

  const saveSettings = async () => {
    if (!desktop || !draft) return;
    setBusyBoth('settings');
    try {
      const saved = await fsApi.setUpdateSettings({
        autoCheck: draft.autoCheck,
        net: {
          mode: draft.mode,
          mirrorId: draft.mirrorId,
          customPrefix: draft.customPrefix,
          proxy: draft.proxy,
          concurrency: draft.concurrency,
        },
      });
      setSettings(saved);
      setDraft({ ...saved.net, autoCheck: saved.autoCheck });
      toast?.('更新网络设置已保存', 'success');
    } catch (err) { toast?.(err.message || '保存更新设置失败', 'error'); } finally { setBusyBoth(''); }
  };

  const target = state?.target;
  const hasUpdate = Boolean(target?.hasUpdate);
  const progress = state?.progress;
  const updateSize = target?.updateKind === 'patch' ? target.patchSize : target?.full?.size;

  return (
    <section className="panel settings-card update-panel">
      <SectionHead title="检查更新与一键更新" subtitle="保持家藏书架最新；更新只替换程序，不会触碰你的藏书与阅读记录" />
      <div className="update-status-card">
        <div className="update-status-head">
          <span className="sa-icon tone-blue"><DownloadCloud size={20} /></span>
          <div className="update-status-main">
            <strong>
              当前版本 v{currentVersion}
              {hasUpdate && <Tag tone="gold">发现新版本 v{target.latestVersion}</Tag>}
              {state?.lastCheck && !hasUpdate && <Tag tone="green">已是最新</Tag>}
            </strong>
            <p>
              {!desktop
                ? '请在桌面软件中使用检查更新与一键更新。'
                : installing
                  ? '更新程序已启动，软件将自动退出并完成安装，稍后重新打开即可。'
                  : state?.downloading
                    ? (progress?.label || '正在下载更新包…')
                    : hasUpdate
                      ? `${target.updateKind === 'patch' ? '增量补丁' : '完整安装包'} · ${sizeText(updateSize) || '待下载'} · 来源：${target.channel || 'GitHub'}`
                      : state?.lastCheck
                        ? `最近检查：${String(state.lastCheck).replace('T', ' ').slice(0, 19)}${settings?.autoCheck ? ' · 启动时自动检查已开启' : ''}`
                        : '点击「检查更新」查看是否有新版本，也可以开启启动时自动检查。'}
            </p>
          </div>
          <div className="update-actions">
            {!hasUpdate && (
              <button type="button" className="btn btn-outline btn-sm" onClick={check} disabled={!desktop || busy === 'check' || state?.checking || state?.downloading}>
                {busy === 'check' || state?.checking ? <Spinner size={14} /> : <RefreshCw size={14} />}检查更新
              </button>
            )}
            {hasUpdate && (
              <button type="button" className="btn btn-primary btn-sm" onClick={oneClickUpdate} disabled={!desktop || Boolean(busy) || state?.downloading || installing}>
                {busy === 'update' || state?.downloading ? <Spinner size={14} /> : <ArrowDownToLine size={14} />}一键更新
              </button>
            )}
            {hasUpdate && state?.downloading && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={cancel}>取消</button>
            )}
          </div>
        </div>

        {state?.downloading && progress && (
          <div className="update-progress">
            <div className="update-progress-top">
              <span>{progress.label || '正在下载…'}</span>
              <span>{progress.percent || 0}%{progress.bytesPerSecond ? ` · ${speedText(progress.bytesPerSecond)}` : ''}</span>
            </div>
            <div className="progress"><span style={{ width: `${Math.max(2, progress.percent || 0)}%`, background: 'var(--accent)' }} /></div>
          </div>
        )}

        {hasUpdate && target.notes && (
          <div className="update-notes">
            <strong><Sparkles size={14} />本次更新说明</strong>
            <p>{target.notes}</p>
          </div>
        )}

        {state?.lastError && (
          <div className="update-error"><AlertCircle size={15} /><span>{state.lastError}</span></div>
        )}

        <p className="settings-hint"><ShieldCheck size={14} />更新包下载后会自动做 SHA512 校验，校验不通过不会安装；若安装失败，旧版本与本地数据均保持不变。升级前建议确认下方自动备份已开启。</p>
      </div>

      {desktop && settings && draft && (
        <details className="update-net" open={showNet} onToggle={(e) => setShowNet(e.target.open)}>
          <summary><Settings2 size={14} />更新网络与下载通道设置</summary>
          <div className="update-net-body">
            <label className="update-check-row">
              <input type="checkbox" checked={Boolean(draft.autoCheck)} onChange={(e) => setDraft((d) => ({ ...d, autoCheck: e.target.checked }))} />
              <span>启动时自动检查更新（静默进行，发现新版本会在设置页提示，不会自动下载安装）</span>
            </label>
            <div className="update-net-grid">
              <label><span>下载通道</span>
                <select className="input select" value={draft.mode} onChange={(e) => setDraft((d) => ({ ...d, mode: e.target.value }))}>
                  {CHANNELS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </label>
              {draft.mode === 'mirror' && (
                <label><span>加速镜像</span>
                  <select className="input select" value={draft.mirrorId} onChange={(e) => setDraft((d) => ({ ...d, mirrorId: e.target.value }))}>
                    {MIRRORS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                </label>
              )}
              {draft.mode === 'custom' && (
                <label><span>自定义加速前缀</span>
                  <input className="input" placeholder="https://your-mirror/" value={draft.customPrefix || ''} onChange={(e) => setDraft((d) => ({ ...d, customPrefix: e.target.value }))} />
                </label>
              )}
              <label><span>代理地址（可选）</span>
                <input className="input" placeholder="http://127.0.0.1:7890" value={draft.proxy || ''} onChange={(e) => setDraft((d) => ({ ...d, proxy: e.target.value }))} />
              </label>
              <label><span>并发分片</span>
                <input className="input" type="number" min="1" max="16" value={draft.concurrency || 8} onChange={(e) => setDraft((d) => ({ ...d, concurrency: Number(e.target.value) }))} />
              </label>
            </div>
            <div className="update-net-foot">
              <button type="button" className="btn btn-outline btn-sm" onClick={saveSettings} disabled={busy === 'settings'}>
                {busy === 'settings' ? <Spinner size={14} /> : <CheckCircle2 size={14} />}保存更新设置
              </button>
              <span className="settings-hint"><Info size={13} />国内网络推荐「自动择优」：优先走 GitHub API，再自动测速选择最快通道。</span>
            </div>
          </div>
        </details>
      )}
    </section>
  );
}
