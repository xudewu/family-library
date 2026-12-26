import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Smartphone, Copy, Check, RefreshCw, ShieldCheck, Wifi, AlertCircle, Loader2, QrCode } from 'lucide-react';
import { api } from '../api.js';
import { Modal, Spinner } from './ui.jsx';

export default function MobilePairModal({ open, onClose, toast, onRefresh }) {
  const [cfg, setCfg] = useState(null);
  const [qr, setQr] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api('/mobile/config');
      setCfg(data);
      if (data.lanUrl) setQr(await QRCode.toDataURL(data.lanUrl, { width: 240, margin: 1, errorCorrectionLevel: 'M' }));
      else setQr('');
    } catch (err) {
      setError(err.message || '读取手机录入配置失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (open) load(); }, [open, load]);

  // 手机扫码录入时，桌面端自动同步刷新书架，让新录入的书马上可见
  useEffect(() => {
    if (!open) return undefined;
    const timer = setInterval(() => { onRefresh?.(); }, 5000);
    return () => clearInterval(timer);
  }, [open, onRefresh]);

  const update = async (body) => {
    setLoading(true);
    try {
      const data = await api('/mobile/config', { method: 'POST', body });
      setCfg(data);
      if (data.lanUrl) setQr(await QRCode.toDataURL(data.lanUrl, { width: 240, margin: 1, errorCorrectionLevel: 'M' }));
      else setQr('');
      toast?.(body.regenerateCode ? '已更换新的配对码，旧配对码立即失效' : (body.enabled ? '手机扫码录入已开启' : '手机扫码录入已关闭'), 'success');
    } catch (err) {
      toast?.(err.message || '操作失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  const copy = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(''), 1600);
    } catch {
      toast?.('复制失败，请手动选中复制', 'error');
    }
  };

  return (
    <Modal
      open={open} onClose={onClose} size="lg"
      title="手机扫码录入"
      subtitle="用手机相机扫条形码，自动查重、联网补全、深度录入，数据直接存进这台电脑"
    >
      <div className="mobile-pair">
        {loading && !cfg && <div className="lookup-loading"><Spinner size={18} /><div><strong>正在读取连接信息…</strong></div></div>}
        {error && <div className="inline-alert error"><AlertCircle size={16} /><span>{error}</span></div>}

        {cfg && (
          <>
            <div className="mp-steps">
              <div><span>1</span><p>手机与电脑连<strong>同一个家庭 WiFi</strong></p></div>
              <div><span>2</span><p>用手机相机<strong>扫下方二维码</strong>打开录入页</p></div>
              <div><span>3</span><p>输入 6 位配对码，即可<strong>扫描书背条形码</strong>录入</p></div>
            </div>

            <div className={`mp-main ${cfg.enabled ? '' : 'is-off'}`}>
              <div className="mp-qr-box">
                {cfg.enabled && qr ? <img src={qr} alt="手机录入二维码" /> : <div className="mp-qr-off"><QrCode size={38} /><span>已关闭</span></div>}
                <span className="mp-qr-caption">手机相机扫一扫</span>
              </div>
              <div className="mp-info">
                <div className="mp-code-line">
                  <span>配对码</span>
                  <strong className="mp-code">{cfg.pairCode}</strong>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(cfg.pairCode, 'code')} title="复制配对码">
                    {copied === 'code' ? <Check size={15} /> : <Copy size={15} />}复制
                  </button>
                </div>
                {cfg.lanUrl ? (
                  <div className="mp-url-line">
                    <span>手机访问地址</span>
                    <div className="mp-url-row">
                      <code>{cfg.lanUrl}</code>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(cfg.lanUrl, 'url')} title="复制地址">
                        {copied === 'url' ? <Check size={15} /> : <Copy size={15} />}
                      </button>
                    </div>
                    {cfg.lanUrls?.length > 1 && (
                      <div className="mp-alt-urls">
                        其他地址：{cfg.lanUrls.slice(1).map((u) => <code key={u}>{u}</code>)}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="inline-alert warn"><Wifi size={16} /><span>没有检测到局域网地址，请确认电脑已连接家庭 WiFi / 有线网络。</span></div>
                )}
                <div className="mp-toggle-row">
                  <label className="switch-label">
                    <input type="checkbox" checked={cfg.enabled} onChange={(e) => update({ enabled: e.target.checked })} disabled={loading} />
                    <span>允许手机录入</span>
                  </label>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => update({ regenerateCode: true })} disabled={loading}>
                    {loading ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}更换配对码
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => onRefresh?.()} title="立即刷新桌面书架">
                    <RefreshCw size={14} />刷新书架
                  </button>
                </div>
              </div>
            </div>

            <div className="mp-feature-grid">
              <div><Smartphone size={17} /><div><strong>先查重，不重复录</strong><p>扫到条形码先核对 ISBN 是否已在书架，已收录会直接提示并可加复本。</p></div></div>
              <div><ShieldCheck size={17} /><div><strong>数据不出家门</strong><p>手机只连到这台电脑的家庭局域网；配对码仅限录入，无法读取备份或删书。</p></div></div>
            </div>

            <p className="mp-tip">
              提示：首次连接若 Windows 防火墙弹出「允许访问网络」，请选择<strong>允许（专用网络）</strong>；建议使用手机自带浏览器（Chrome / Safari）打开录入页，以便调用后置摄像头。
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
