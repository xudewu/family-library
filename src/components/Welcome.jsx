import React, { useState } from 'react';
import { ArrowRight, BookOpen, CheckCircle2, Sparkles, ShieldCheck } from 'lucide-react';
import { api } from '../api.js';
import { Spinner, Field } from './ui.jsx';

export default function Welcome({ onDone, toast }) {
  const [familyName, setFamilyName] = useState('我们的家');
  const [readerName, setReaderName] = useState('我');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const start = async (e) => {
    e?.preventDefault?.();
    if (!familyName.trim() || !readerName.trim()) { setError('请填写家庭名称和你的称呼'); return; }
    setBusy('start');
    setError('');
    try {
      await api('/onboarding', { method: 'POST', body: { familyName: familyName.trim(), readerName: readerName.trim() } });
      toast?.('书房已经准备好了，去添加第一本书吧', 'success');
      await onDone();
    } catch (err) {
      setError(err.message || '创建失败，请重试');
    } finally {
      setBusy('');
    }
  };

  const loadDemo = async () => {
    setBusy('demo');
    setError('');
    try {
      const res = await api('/demo/load', { method: 'POST', body: {} });
      toast?.(`示例书房已布置好：${res.books} 本书、${res.readers} 位家人`, 'success');
      await onDone();
    } catch (err) {
      setError(err.message || '载入示例数据失败');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="welcome-art">
          <div className="welcome-art-top">
            <span className="brand-mark big"><i /><i /><i /></span>
            <span className="welcome-kicker">家藏书架 · FAMILY SHELF</span>
          </div>
          <div className="welcome-headline">
            <h1>把一家人的阅读，<br />收进一座书房。</h1>
            <p>扫一下书背的条形码，出版社、封面和简介就会自动来到书架上；每一次翻开书的时间、进度与感想，也都值得被好好记住。</p>
          </div>
          <div className="shelf-scene" aria-hidden="true">
            <div className="scene-book b1"><span>活着</span></div>
            <div className="scene-book b2"><span>三体</span></div>
            <div className="scene-book b3"><span>红楼梦</span></div>
            <div className="scene-book b4"><span>小王子</span></div>
            <div className="scene-book b5"><span>夏洛的网</span></div>
            <div className="scene-plant"><i /><i /><i /><i /><i /></div>
            <div className="scene-shelf" />
          </div>
          <ul className="welcome-points">
            <li><ShieldCheck size={16} />本地优先，藏书与笔记只保存在这台电脑</li>
            <li><Sparkles size={16} />扫码 / ISBN / 书名搜索，自动补全书目与封面</li>
            <li><BookOpen size={16} />多位家人、多次阅读、阅读规律分析</li>
          </ul>
        </div>
        <div className="welcome-form">
          <span className="eyebrow">初次见面</span>
          <h2>先给你的书房起个名字</h2>
          <p className="welcome-sub">只需要一分钟。之后随时可以在「设置」里修改，或添加更多家人。</p>
          <form onSubmit={start} className="welcome-fields">
            <Field label="家庭名称">
              <input className="input input-lg" value={familyName} onChange={(e) => setFamilyName(e.target.value)} maxLength={40} placeholder="例如：书香之家" />
            </Field>
            <Field label="你的称呼" hint="会成为第一位读者">
              <input className="input input-lg" value={readerName} onChange={(e) => setReaderName(e.target.value)} maxLength={20} placeholder="例如：林爸" />
            </Field>
            {error && <div className="inline-alert error"><span>{error}</span></div>}
            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={Boolean(busy)}>
              {busy === 'start' ? <Spinner size={18} /> : <ArrowRight size={18} />}{busy === 'start' ? '正在布置书房…' : '开始布置我的书房'}
            </button>
          </form>
          <div className="welcome-divider"><span>或者，先逛逛</span></div>
          <button type="button" className="btn btn-cream-outline btn-lg btn-block" onClick={loadDemo} disabled={Boolean(busy)}>
            {busy === 'demo' ? <Spinner size={18} /> : <Sparkles size={18} />}{busy === 'demo' ? '正在摆放示例藏书…' : '载入示例书房，先体验一下'}
          </button>
          <p className="welcome-note"><CheckCircle2 size={14} />示例数据只用于体验，随时可以在设置里一键清空，不会影响你自己的藏书。</p>
        </div>
      </div>
    </div>
  );
}
