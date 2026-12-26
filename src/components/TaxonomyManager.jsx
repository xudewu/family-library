import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, BookMarked, Check, Layers, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../api.js';
import { ConfirmModal, Field, Modal, Spinner, Tag } from './ui.jsx';
import { FIELD_TYPE_LABEL } from '../utils.js';

const COLORS = ['#B4532A', '#2F6F62', '#C88A2E', '#3E6B8C', '#8A4B6B', '#5C6142', '#7A5C3E', '#4B5B8A'];

const EMPTY_CAT = { name: '', color: '#B4532A', description: '' };
const EMPTY_FIELD = { name: '', label: '', type: 'text', options: '' };

export default function TaxonomyManager({ open, onClose, toast, onChanged }) {
  const [tab, setTab] = useState('categories');
  const [vocab, setVocab] = useState(null);
  const [cats, setCats] = useState([]);
  const [fields, setFields] = useState([]);
  const [catDraft, setCatDraft] = useState(EMPTY_CAT);
  const [fieldDraft, setFieldDraft] = useState(EMPTY_FIELD);
  const [editCat, setEditCat] = useState(null);
  const [editField, setEditField] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [delTarget, setDelTarget] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await api('/taxonomy');
      setVocab(res);
      setCats(res.customCategories || []);
      setFields(res.customFields || []);
      setError('');
    } catch (err) {
      setError(err.message || '加载分类配置失败');
    }
  }, []);

  useEffect(() => { if (open) load(); }, [open, load]);

  const resetDrafts = () => {
    setCatDraft(EMPTY_CAT); setEditCat(null);
    setFieldDraft(EMPTY_FIELD); setEditField(null);
    setError('');
  };

  const saveCat = async (e) => {
    e?.preventDefault?.();
    setBusy('cat'); setError('');
    try {
      const body = { name: catDraft.name.trim(), color: catDraft.color, description: catDraft.description.trim() };
      if (editCat) await api(`/custom-categories/${editCat.id}`, { method: 'PUT', body });
      else await api('/custom-categories', { method: 'POST', body });
      toast?.(editCat ? '自定义分类已更新' : '自定义分类已添加', 'success');
      setCatDraft(EMPTY_CAT); setEditCat(null);
      await load();
      onChanged?.();
    } catch (err) { setError(err.message || '保存失败'); } finally { setBusy(''); }
  };

  const saveField = async (e) => {
    e?.preventDefault?.();
    setBusy('field'); setError('');
    try {
      const body = {
        name: fieldDraft.name.trim(), label: fieldDraft.label.trim() || fieldDraft.name.trim(),
        type: fieldDraft.type, options: fieldDraft.type === 'select' ? fieldDraft.options : '',
      };
      if (editField) await api(`/custom-fields/${editField.id}`, { method: 'PUT', body });
      else await api('/custom-fields', { method: 'POST', body });
      toast?.(editField ? '自定义字段已更新' : '自定义字段已添加', 'success');
      setFieldDraft(EMPTY_FIELD); setEditField(null);
      await load();
      onChanged?.();
    } catch (err) { setError(err.message || '保存失败'); } finally { setBusy(''); }
  };

  const confirmDelete = async () => {
    if (!delTarget) return;
    setBusy('delete'); setError('');
    try {
      const url = delTarget.kind === 'cat' ? `/custom-categories/${delTarget.item.id}` : `/custom-fields/${delTarget.item.id}`;
      await api(url, { method: 'DELETE' });
      toast?.(delTarget.kind === 'cat' ? '分类已删除（书籍上的关联已移除）' : '字段已删除（书籍上的字段值已移除）', 'success');
      setDelTarget(null);
      await load();
      onChanged?.();
    } catch (err) { setError(err.message || '删除失败'); } finally { setBusy(''); }
  };

  return (
    <Modal
      open={open}
      onClose={() => { resetDrafts(); onClose?.(); }}
      title="分类与自定义字段"
      subtitle="系统词表可直接选用，也可以按自家藏书习惯建立自己的分类与字段"
      size="lg"
    >
      <div className="taxonomy-tabs">
        <button type="button" className={tab === 'categories' ? 'active' : ''} onClick={() => { setTab('categories'); setError(''); }}><Layers size={15} />自定义分类</button>
        <button type="button" className={tab === 'fields' ? 'active' : ''} onClick={() => { setTab('fields'); setError(''); }}><Sparkles size={15} />自定义字段</button>
        <button type="button" className={tab === 'vocab' ? 'active' : ''} onClick={() => { setTab('vocab'); setError(''); }}><BookMarked size={15} />系统词表</button>
      </div>

      {error && <div className="inline-alert error"><AlertCircle size={16} /><span>{error}</span></div>}

      {tab === 'categories' && (
        <div className="taxonomy-pane">
          <form className="taxonomy-form" onSubmit={saveCat}>
            <div className="taxonomy-form-head">
              <strong>{editCat ? '编辑自定义分类' : '新建自定义分类'}</strong>
              {editCat && <button type="button" className="link-btn" onClick={() => { setEditCat(null); setCatDraft(EMPTY_CAT); }}>取消编辑</button>}
            </div>
            <div className="taxonomy-form-grid">
              <Field label="分类名称" required><input className="input" value={catDraft.name} onChange={(e) => setCatDraft((d) => ({ ...d, name: e.target.value }))} placeholder="如：爸爸的枕边书、获奖绘本" maxLength={40} /></Field>
              <Field label="颜色"><div className="color-picker">{COLORS.map((c) => <button type="button" key={c} className={`color-dot ${catDraft.color === c ? 'active' : ''}`} style={{ background: c }} onClick={() => setCatDraft((d) => ({ ...d, color: c }))} aria-label={c}>{catDraft.color === c && <Check size={12} />}</button>)}</div></Field>
              <Field label="说明" className="span-2"><input className="input" value={catDraft.description} onChange={(e) => setCatDraft((d) => ({ ...d, description: e.target.value }))} placeholder="可选：什么书归到这一类" maxLength={200} /></Field>
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy === 'cat' || !catDraft.name.trim()}>
              {busy === 'cat' ? <Spinner size={14} /> : <Plus size={14} />}{editCat ? '保存修改' : '添加分类'}
            </button>
          </form>

          <div className="taxonomy-list">
            <div className="taxonomy-list-head"><strong>已建立的自定义分类</strong><span>{cats.length} 个</span></div>
            {cats.length === 0 ? <p className="muted-note">还没有自定义分类。一本书可以同时归入多个自定义分类，方便按你的习惯独立归档。</p> : (
              <div className="taxonomy-items">
                {cats.map((c) => (
                  <div className="taxonomy-item" key={c.id}>
                    <span className="taxonomy-color" style={{ background: c.color }} />
                    <div className="taxonomy-item-main">
                      <strong>{c.name}</strong>
                      {c.description && <span className="taxonomy-item-desc">{c.description}</span>}
                    </div>
                    <button type="button" className="icon-btn" onClick={() => { setEditCat(c); setCatDraft({ name: c.name, color: c.color, description: c.description || '' }); }} aria-label="编辑"><Pencil size={14} /></button>
                    <button type="button" className="icon-btn danger-text" onClick={() => setDelTarget({ kind: 'cat', item: c })} aria-label="删除"><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'fields' && (
        <div className="taxonomy-pane">
          <form className="taxonomy-form" onSubmit={saveField}>
            <div className="taxonomy-form-head">
              <strong>{editField ? '编辑自定义字段' : '新建自定义字段'}</strong>
              {editField && <button type="button" className="link-btn" onClick={() => { setEditField(null); setFieldDraft(EMPTY_FIELD); }}>取消编辑</button>}
            </div>
            <div className="taxonomy-form-grid">
              <Field label="字段标识" required hint="用于区分字段，中英文/数字/下划线"><input className="input" value={fieldDraft.name} onChange={(e) => setFieldDraft((d) => ({ ...d, name: e.target.value }))} placeholder="如：藏书编号、装帧版本" maxLength={40} /></Field>
              <Field label="显示名称"><input className="input" value={fieldDraft.label} onChange={(e) => setFieldDraft((d) => ({ ...d, label: e.target.value }))} placeholder="留空则同字段标识" maxLength={60} /></Field>
              <Field label="字段类型">
                <select className="input select" value={fieldDraft.type} onChange={(e) => setFieldDraft((d) => ({ ...d, type: e.target.value }))}>
                  {(vocab?.fieldTypes || ['text', 'number', 'date', 'select']).map((t) => <option key={t} value={t}>{FIELD_TYPE_LABEL[t] || t}</option>)}
                </select>
              </Field>
              {fieldDraft.type === 'select' && (
                <Field label="下拉选项" required hint="用逗号分隔"><input className="input" value={fieldDraft.options} onChange={(e) => setFieldDraft((d) => ({ ...d, options: e.target.value }))} placeholder="如：精装,平装,典藏版" /></Field>
              )}
            </div>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy === 'field' || !fieldDraft.name.trim()}>
              {busy === 'field' ? <Spinner size={14} /> : <Plus size={14} />}{editField ? '保存修改' : '添加字段'}
            </button>
          </form>

          <div className="taxonomy-list">
            <div className="taxonomy-list-head"><strong>已建立的自定义字段</strong><span>{fields.length} 个</span></div>
            {fields.length === 0 ? <p className="muted-note">还没有自定义字段。可以在每本书的编辑表单里填写这些值，也可以导出到 CSV。</p> : (
              <div className="taxonomy-items">
                {fields.map((f) => (
                  <div className="taxonomy-item" key={f.id}>
                    <div className="taxonomy-item-main">
                      <strong>{f.label}</strong>
                      <span className="taxonomy-item-desc">{f.name} · {FIELD_TYPE_LABEL[f.type] || f.type}{f.options?.length ? ` · ${f.options.join(' / ')}` : ''}</span>
                    </div>
                    <button type="button" className="icon-btn" onClick={() => { setEditField(f); setFieldDraft({ name: f.name, label: f.label, type: f.type, options: (f.options || []).join(', ') }); }} aria-label="编辑"><Pencil size={14} /></button>
                    <button type="button" className="icon-btn danger-text" onClick={() => setDelTarget({ kind: 'field', item: f })} aria-label="删除"><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'vocab' && vocab && (
        <div className="taxonomy-pane vocab-pane">
          <p className="muted-note">以下为系统自带的推荐词表，录入图书时可直接点选或输入，不需要提前创建；它们和自定义分类、自定义字段可以一起使用。</p>
          <div className="vocab-block">
            <h4>分类树（顶层大类 → 细分类）</h4>
            {Object.entries(vocab.categoryTree || {}).map(([group, list]) => (
              <div className="vocab-row" key={group}>
                <strong>{group}</strong>
                <div className="vocab-chips">{list.map((c) => <Tag key={c} tone="muted">{c}</Tag>)}</div>
              </div>
            ))}
          </div>
          <div className="vocab-block">
            <h4>风格 / 体裁</h4>
            <div className="vocab-chips">{(vocab.genres || []).map((g) => <Tag key={g} tone="clay">{g}</Tag>)}</div>
          </div>
          <div className="vocab-block">
            <h4>适读年龄分档</h4>
            <div className="vocab-chips">{(vocab.ageBands || []).map((b) => <Tag key={b.key} tone="green">{b.label}</Tag>)}</div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(delTarget)}
        onClose={() => { if (!busy) setDelTarget(null); }}
        onConfirm={confirmDelete}
        title={delTarget?.kind === 'cat' ? '删除自定义分类？' : '删除自定义字段？'}
        message={delTarget ? `「${delTarget.item.name}」将从所有分类配置中移除，书籍上已关联的${delTarget.kind === 'cat' ? '分类标记' : '字段值'}也会被清除。删除前系统会自动生成保护快照。` : ''}
        confirmLabel="确认删除"
        danger
        busy={busy === 'delete'}
      />
    </Modal>
  );
}
