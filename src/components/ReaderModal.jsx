import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, UserPlus } from 'lucide-react';
import { api } from '../api.js';
import { Modal, Spinner, Avatar, Field } from './ui.jsx';
import { READER_COLORS, READER_EMOJIS } from '../utils.js';

const RELATIONS = ['爸爸', '妈妈', '儿子', '女儿', '爷爷', '奶奶', '外公', '外婆', '其他'];

export default function ReaderModal({ open, onClose, reader = null, onSaved, toast }) {
  const isEdit = Boolean(reader);
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('');
  const [color, setColor] = useState(READER_COLORS[0]);
  const [emoji, setEmoji] = useState('📖');
  const [birthYear, setBirthYear] = useState('');
  const [goal, setGoal] = useState('12');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(reader?.name || '');
    setRelation(reader?.relation || '');
    setColor(reader?.color || READER_COLORS[0]);
    setEmoji(reader?.emoji || '📖');
    setBirthYear(reader?.birth_year ? String(reader.birth_year) : '');
    setGoal(String(reader?.yearly_goal ?? 12));
    setError('');
    setSaving(false);
  }, [open, reader]);

  const submit = async (e) => {
    e?.preventDefault?.();
    if (!name.trim()) { setError('请填写称呼或姓名'); return; }
    setSaving(true);
    setError('');
    const body = { name: name.trim(), relation: relation.trim(), color, emoji, birth_year: birthYear === '' ? null : Number(birthYear), yearly_goal: Number(goal) || 0 };
    try {
      const res = isEdit
        ? await api(`/readers/${reader.id}`, { method: 'PUT', body })
        : await api('/readers', { method: 'POST', body });
      toast?.(isEdit ? '读者信息已更新' : `欢迎${res.item.name}加入书房`, 'success');
      onSaved?.(res.item);
      onClose?.();
    } catch (err) {
      setError(err.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={saving ? undefined : onClose}
      title={isEdit ? '编辑读者' : '添加一位家人'}
      subtitle="每位家人都可以有自己的阅读记录、阅读笔记和年度目标"
      size="md"
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
          <button type="submit" form="reader-form" className="btn btn-primary" disabled={saving}>
            {saving ? <Spinner size={16} /> : (isEdit ? <Check size={16} /> : <UserPlus size={16} />)}{saving ? '保存中…' : (isEdit ? '保存修改' : '添加家人')}
          </button>
        </>
      )}
    >
      <form id="reader-form" className="reader-form" onSubmit={submit}>
        <div className="reader-preview-row">
          <Avatar reader={{ name: name || '新', color, emoji }} size={64} showRing />
          <div>
            <strong>{name || '新读者'}</strong>
            <span>{relation || '家庭成员'} · 年度目标 {goal || 0} 本</span>
          </div>
        </div>
        <div className="form-grid two">
          <Field label="称呼 / 姓名" required><input autoFocus className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：小满" maxLength={40} /></Field>
          <Field label="家庭身份" hint="可自定义">
            <input className="input" value={relation} onChange={(e) => setRelation(e.target.value)} placeholder="爸爸 / 妈妈 / 女儿…" maxLength={30} />
          </Field>
        </div>
        <div className="relation-chips">
          {RELATIONS.map((r) => <button type="button" key={r} className={relation === r ? 'active' : ''} onClick={() => setRelation(r)}>{r}</button>)}
        </div>
        <div className="form-grid two">
          <div className="field">
            <span className="field-label">头像颜色</span>
            <div className="swatches">
              {READER_COLORS.map((c) => (
                <button type="button" key={c} className={`swatch ${color === c ? 'active' : ''}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c}>
                  {color === c && <Check size={14} />}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">头像表情</span>
            <div className="emoji-grid">
              {READER_EMOJIS.map((e) => <button type="button" key={e} className={emoji === e ? 'active' : ''} onClick={() => setEmoji(e)}>{e}</button>)}
            </div>
          </div>
        </div>
        <div className="form-grid two">
          <Field label="出生年份" hint="可选，用于了解年龄阶段">
            <input type="number" className="input" min="1900" max="2035" placeholder="例如 2014" value={birthYear} onChange={(e) => setBirthYear(e.target.value)} />
          </Field>
          <Field label="年度阅读目标" hint="本 / 年">
            <input type="number" className="input" min="0" max="999" value={goal} onChange={(e) => setGoal(e.target.value)} />
          </Field>
        </div>
        {error && <div className="inline-alert error"><AlertCircle size={16} /><span>{error}</span></div>}
      </form>
    </Modal>
  );
}
