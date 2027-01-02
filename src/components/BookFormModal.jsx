import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ScanBarcode, Search, PenLine, Camera, CameraOff, ImagePlus, X, ArrowLeft, BookPlus, CheckCircle2, AlertCircle, RefreshCw, Upload, Link as LinkIcon, Sparkles, Plus,
} from 'lucide-react';
import { api, qs, fileToDataUrl } from '../api.js';
import { Modal, Spinner, BookCover, ProviderPills, Field, Tag } from './ui.jsx';
import { sourceLabel, OWNERSHIP_LABEL, SHELF_STATE_LABEL, PURCHASE_CHANNELS, formatMoney } from '../utils.js';

const EMPTY_DRAFT = {
  isbn: '', title: '', subtitle: '', orig_title: '', authors: '', author_country: '', author_era: '', author_birth: '', author_death: '',
  translators: '', publisher: '', published_date: '', pages: '', word_count: '',
  price: '', list_price: '', purchase_price: '', purchase_date: '', purchase_channel: '', currency: 'CNY',
  shelf_state: 'shelf', ownership: 'owned', copy_count: '1', age_min: '', age_max: '',
  binding: '', series: '', series_no: '', language: '', category: '', genre: '', location: '', tags: '', description: '', notes: '', cover_url: '',
  source: 'manual', source_url: '', external_rating: '', external_rating_count: '', extra: {},
  custom_category_ids: [], custom_fields: {},
};

function extractPrice(v) {
  if (v == null) return null;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return n;
  const m = String(v).replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function toDraft(book) {
  const listP = book.list_price != null ? book.list_price : extractPrice(book.price);
  return {
    ...EMPTY_DRAFT,
    isbn: book.isbn || '',
    title: book.title || '',
    subtitle: book.subtitle || '',
    orig_title: book.orig_title || '',
    authors: book.authors || '',
    author_country: book.author_country || '',
    author_era: book.author_era || '',
    author_birth: book.author_birth || '',
    author_death: book.author_death || '',
    translators: book.translators || '',
    publisher: book.publisher || '',
    published_date: book.published_date || '',
    pages: book.pages == null ? '' : String(book.pages),
    word_count: book.word_count == null ? '' : String(book.word_count),
    price: book.price || '',
    list_price: listP == null ? '' : String(listP),
    purchase_price: book.purchase_price == null ? '' : String(book.purchase_price),
    purchase_date: book.purchase_date || '',
    purchase_channel: book.purchase_channel || '',
    currency: book.currency || 'CNY',
    shelf_state: book.shelf_state || 'shelf',
    ownership: book.ownership || 'owned',
    copy_count: String(book.copy_count || 1),
    age_min: book.age_min == null ? '' : String(book.age_min),
    age_max: book.age_max == null ? '' : String(book.age_max),
    binding: book.binding || '',
    series: book.series || '',
    series_no: book.series_no || '',
    language: book.language || '',
    category: book.category || '',
    genre: book.genre || '',
    location: book.location || '',
    tags: Array.isArray(book.tags) ? book.tags.join(', ') : (book.tags || ''),
    description: book.description || '',
    notes: book.notes || '',
    cover_url: book.cover_url || '',
    source: book.source || 'manual',
    source_url: book.source_url || '',
    external_rating: book.external_rating == null ? '' : String(book.external_rating),
    external_rating_count: book.external_rating_count == null ? '' : String(book.external_rating_count),
    extra: book.extra || {},
    custom_category_ids: Array.isArray(book.custom_category_ids) ? book.custom_category_ids : (book.custom_categories || []).map((c) => c.id),
    custom_fields: book.custom_fields || {},
  };
}

const DEFAULT_CATEGORIES = ['文学', '科幻', '历史', '儿童', '技术', '心理', '哲学', '传记', '社科', '艺术', '经管', '科普', '诗歌', '散文', '推理', '其他'];

export default function BookFormModal({ open, onClose, onSaved, editBook = null, onOpenBook, toast, defaultTab = 'scan', defaultShelfState = 'shelf' }) {
  const isEdit = Boolean(editBook);
  const [view, setView] = useState('scan'); // scan | search | manual | form | existing
  const [tab, setTab] = useState(defaultTab);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [coverPreview, setCoverPreview] = useState('');
  const [coverPreviewError, setCoverPreviewError] = useState(false);
  const [coverData, setCoverData] = useState(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const [isbnInput, setIsbnInput] = useState('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [providers, setProviders] = useState([]);
  const [notFound, setNotFound] = useState(null);
  const [existingBook, setExistingBook] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResults, setSearchResults] = useState(null);
  const [searchProviders, setSearchProviders] = useState([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [backToSearch, setBackToSearch] = useState(false);
  const [vocab, setVocab] = useState({ categories: DEFAULT_CATEGORIES, genres: [], ageBands: [], customCategories: [], customFields: [] });
  const [newCatName, setNewCatName] = useState('');
  const [creatingCat, setCreatingCat] = useState(false);

  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const readerRef = useRef(null);
  const isbnRef = useRef(null);
  const lookupRef = useRef(null);
  const fileRef = useRef(null);

  const stopScan = useCallback(() => {
    try { controlsRef.current?.stop(); } catch { /* ignore */ }
    controlsRef.current = null;
    setScanning(false);
  }, []);

  // 每次打开时重置
  useEffect(() => {
    if (!open) { stopScan(); return; }
    setFormError('');
    setNotFound(null);
    setExistingBook(null);
    setProviders([]);
    setLookupLoading(false);
    setSearchResults(null);
    setSearchProviders([]);
    setSearchQuery('');
    setIsbnInput('');
    setCoverData(null);
    setRemoveCover(false);
    setBackToSearch(false);
    if (isEdit) {
      setDraft(toDraft(editBook));
      setCoverPreview(editBook.cover_endpoint || '');
      setView('form');
      setTab('manual');
    } else {
      setDraft({ ...EMPTY_DRAFT, shelf_state: defaultShelfState || 'shelf' });
      setCoverPreview('');
      setTab(defaultTab);
      setView(defaultTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editBook, defaultTab, defaultShelfState]);

  useEffect(() => {
    if (!open) return;
    api('/taxonomy').then((res) => setVocab({
      categories: res.categories?.length ? res.categories : DEFAULT_CATEGORIES,
      genres: res.genres || [],
      ageBands: res.ageBands || [],
      customCategories: res.customCategories || [],
      customFields: res.customFields || [],
    })).catch(() => { /* 保留默认词表 */ });
  }, [open]);

  useEffect(() => { setCoverPreviewError(false); }, [coverPreview]);

  useEffect(() => () => stopScan(), [stopScan]);

  // 切走扫码页时关闭摄像头
  useEffect(() => {
    if (!open || view !== 'scan') stopScan();
  }, [open, view, stopScan]);

  useEffect(() => {
    if (open && view === 'scan' && !isEdit) {
      const t = setTimeout(() => isbnRef.current?.focus(), 120);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [open, view, isEdit]);

  const handleLookup = useCallback(async (raw) => {
    const value = String(raw || '').trim();
    if (!value) { setNotFound({ message: '请先输入 ISBN', providers: [] }); return; }
    stopScan();
    setLookupLoading(true);
    setNotFound(null);
    setExistingBook(null);
    setProviders([]);
    try {
      const res = await api(`/metadata/isbn/${encodeURIComponent(value)}`);
      setProviders(res.providers || []);
      if (res.found && res.book) {
        if (res.existingBookId) {
          setExistingBook({ id: res.existingBookId, ...res.book, isbn: res.isbn });
          setView('existing');
          return;
        }
        const d = toDraft(res.book);
        d.isbn = res.isbn || d.isbn;
        d.source = res.book.source || 'douban';
        d.extra = res.book.extra || {};
        setDraft(d);
        setCoverPreview(res.book.cover_url || '');
        setCoverData(null);
        setRemoveCover(false);
        setBackToSearch(false);
        setView('form');
        setFormError('');
      } else {
        setNotFound({ message: '各来源都没有查到这本书的完整信息。可以手动补充，或换个 ISBN 再试。', isbn: res.isbn, providers: res.providers || [] });
      }
    } catch (err) {
      setNotFound({ message: err.message || '查询失败，请稍后再试', providers: err.data?.providers || [] });
    } finally {
      setLookupLoading(false);
    }
  }, [stopScan]);

  lookupRef.current = handleLookup;

  const startScan = useCallback(async (preferredId) => {
    setScanError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('当前环境不支持摄像头，请使用扫码枪或手动输入 ISBN。');
      return;
    }
    stopScan();
    try {
      setScanning(true);
      const targetId = preferredId || deviceId || undefined;
      const onCode = (text) => {
        try { controlsRef.current?.stop(); } catch { /* ignore */ }
        controlsRef.current = null;
        setScanning(false);
        setIsbnInput(text);
        lookupRef.current?.(text);
      };
      // 桌面端 Chromium 优先用原生 BarcodeDetector（零额外 JS）；不支持时按需动态加载 ZXing
      const Native = typeof window !== 'undefined' ? window.BarcodeDetector : null;
      let native = null;
      if (Native && typeof Native.getSupportedFormats === 'function') {
        try {
          const fmts = await Native.getSupportedFormats();
          if (fmts.includes('ean_13')) native = new Native({ formats: ['ean_13', 'ean_8', 'upc_a'] });
        } catch { /* 回退 ZXing */ }
      }
      if (native) {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: targetId ? { deviceId: { exact: targetId } } : { facingMode: 'environment' },
        });
        const video = videoRef.current;
        video.srcObject = stream;
        await video.play();
        let alive = true;
        let rafId = 0;
        const tick = async () => {
          if (!alive) return;
          try {
            const codes = await native.detect(video);
            if (codes && codes.length) {
              alive = false;
              onCode(codes[0].rawValue);
              return;
            }
          } catch { /* 单帧失败继续 */ }
          if (alive) rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
        controlsRef.current = { stop: () => { alive = false; cancelAnimationFrame(rafId); stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; } };
      } else {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const reader = readerRef.current || new BrowserMultiFormatReader();
        readerRef.current = reader;
        const controls = await reader.decodeFromVideoDevice(targetId, videoRef.current, (result) => {
          if (result) onCode(result.getText());
        });
        controlsRef.current = controls;
      }
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        const cams = list.filter((d) => d.kind === 'videoinput');
        setDevices(cams);
        if (!preferredId && cams[0]?.deviceId) setDeviceId(cams[0].deviceId);
      } catch { /* ignore */ }
    } catch (err) {
      setScanning(false);
      const name = err?.name || '';
      let msg = '无法开启摄像头，请检查系统相机权限。';
      if (name === 'NotAllowedError' || name === 'SecurityError') msg = '摄像头权限被拒绝，请在系统设置中允许访问相机，或改用扫码枪 / 手动输入。';
      else if (name === 'NotFoundError' || name === 'OverconstrainedError') msg = '没有找到可用的摄像头，请连接摄像头或直接输入 ISBN。';
      else if (name === 'NotReadableError') msg = '摄像头正被其他程序占用，请关闭后重试。';
      setScanError(msg);
    }
  }, [deviceId, stopScan]);

  const switchTab = (next) => {
    stopScan();
    setTab(next);
    setView(next);
    setNotFound(null);
    setExistingBook(null);
    setFormError('');
    setProviders([]);
    if (next === 'manual') {
      setDraft({ ...EMPTY_DRAFT, shelf_state: defaultShelfState || 'shelf' });
      setCoverPreview('');
      setCoverData(null);
      setRemoveCover(false);
      setBackToSearch(false);
    }
  };

  const handleSearch = async (e) => {
    e?.preventDefault?.();
    const q = searchQuery.trim();
    if (!q) return;
    setSearchLoading(true);
    setSearchResults(null);
    try {
      const res = await api(`/metadata/search${qs({ q })}`);
      setSearchResults(res.results || []);
      setSearchProviders(res.providers || []);
    } catch (err) {
      setSearchResults([]);
      setSearchProviders([]);
      toast?.(err.message || '搜索失败', 'error');
    } finally {
      setSearchLoading(false);
    }
  };

  const chooseResult = (r) => {
    if (r.existingBookId) {
      setExistingBook({ id: r.existingBookId, ...r });
      setView('existing');
      return;
    }
    setDraft(toDraft({ ...r, tags: r.extra?.tags || [] }));
    setCoverPreview(r.cover_url || '');
    setCoverData(null);
    setRemoveCover(false);
    setProviders([]);
    setBackToSearch(true);
    setFormError('');
    setView('form');
  };

  const setField = (key, value) => setDraft((d) => ({ ...d, [key]: value }));

  const toggleCustomCategory = (id) => setDraft((d) => {
    const ids = d.custom_category_ids || [];
    return { ...d, custom_category_ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] };
  });

  const setCustomFieldValue = (name, value) => setDraft((d) => ({
    ...d, custom_fields: { ...(d.custom_fields || {}), [name]: value },
  }));

  const quickCreateCategory = async () => {
    const name = newCatName.trim();
    if (!name) return;
    setCreatingCat(true);
    try {
      const res = await api('/custom-categories', { method: 'POST', body: { name } });
      setVocab((v) => ({ ...v, customCategories: [...(v.customCategories || []), res.item] }));
      setDraft((d) => ({ ...d, custom_category_ids: [...(d.custom_category_ids || []), res.item.id] }));
      setNewCatName('');
      toast?.('自定义分类已创建并勾选', 'success');
    } catch (err) { toast?.(err.message || '创建分类失败', 'error'); } finally { setCreatingCat(false); }
  };

  const applyAgeBand = (band) => {
    setDraft((d) => ({ ...d, age_min: band.key === 'all' ? '' : String(band.min), age_max: band.key === 'all' ? '' : String(band.max) }));
  };

  const inferAuthor = async () => {
    if (!draft.authors.trim()) { toast?.('请先填写作者名', 'error'); return; }
    try {
      const res = await api(`/metadata/author-hint?name=${encodeURIComponent(draft.authors.trim())}`);
      let filled = 0;
      setDraft((d) => {
        const next = { ...d };
        for (const k of ['author_country', 'author_era', 'author_birth', 'author_death']) {
          if (res[k] && !next[k]) { next[k] = res[k]; filled += 1; }
        }
        return next;
      });
      toast?.(filled ? `已补全 ${filled} 项作者档案，可继续修改` : '没有找到这位作者的预设信息，可手动填写', filled ? 'success' : 'info');
    } catch (err) {
      toast?.(err.message || '推断失败', 'error');
    }
  };

  const handleCoverFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCoverUploading(true);
    try {
      const dataUrl = await fileToDataUrl(file, 6);
      setCoverData(dataUrl);
      setCoverPreview(dataUrl);
      setRemoveCover(false);
      toast?.('封面已选好，保存后生效', 'success');
    } catch (err) {
      toast?.(err.message, 'error');
    } finally {
      setCoverUploading(false);
    }
  };

  const handleCoverUrlChange = (value) => {
    setField('cover_url', value);
    if (!coverData) {
      setCoverPreview(value.trim());
      setRemoveCover(!value.trim());
    }
  };

  const clearCover = () => {
    setCoverData(null);
    setCoverPreview('');
    setDraft((d) => ({ ...d, cover_url: '' }));
    setRemoveCover(true);
  };

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    if (!draft.title.trim()) { setFormError('请填写书名'); return; }
    setSaving(true);
    setFormError('');
    if (draft.age_min !== '' && draft.age_max !== '' && Number(draft.age_min) > Number(draft.age_max)) {
      setFormError('适读年龄下限不能大于上限');
      return;
    }
    const payload = {
      ...draft,
      title: draft.title.trim(),
      pages: draft.pages === '' ? null : Number(draft.pages),
      word_count: draft.word_count === '' ? null : draft.word_count,
      list_price: draft.list_price === '' ? null : Number(draft.list_price),
      purchase_price: draft.purchase_price === '' ? null : Number(draft.purchase_price),
      copy_count: Number(draft.copy_count) || 1,
      age_min: draft.age_min === '' ? null : Number(draft.age_min),
      age_max: draft.age_max === '' ? null : Number(draft.age_max),
      external_rating: draft.external_rating === '' ? null : Number(draft.external_rating),
      external_rating_count: draft.external_rating_count === '' ? null : Number(draft.external_rating_count),
      source: draft.source || 'manual',
      extra: draft.extra || {},
      custom_category_ids: draft.custom_category_ids || [],
      custom_fields: draft.custom_fields || {},
    };
    if (coverData) payload.cover_data = coverData;
    if (removeCover) payload.remove_cover = true;
    try {
      const res = isEdit
        ? await api(`/books/${editBook.id}`, { method: 'PUT', body: payload })
        : await api('/books', { method: 'POST', body: payload });
      toast?.(isEdit ? '图书信息已更新' : `《${res.item.title}》已加入书架`, 'success');
      onSaved?.(res.item, isEdit);
      onClose?.();
    } catch (err) {
      setFormError(err.message || '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const openExisting = () => {
    const id = existingBook?.id;
    onClose?.();
    if (id) onOpenBook?.(id);
  };

  const isFormView = view === 'form' || view === 'manual';
  const title = isEdit ? '编辑图书' : (view === 'form' ? (backToSearch ? '确认图书信息' : '补充图书信息') : '添加图书');
  const subtitle = isEdit ? '修改后的信息只保存在这台电脑上' : (view === 'form' ? '信息已尽量自动填好，你可以再核对、补充' : (view === 'manual' ? '没有找到也没关系，亲手把这本书的信息记下来' : '扫一扫、搜一搜，或者亲手录入'));

  const footer = view === 'form' && !isEdit ? (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => { setView(backToSearch ? 'search' : 'manual'); setTab(backToSearch ? 'search' : 'manual'); }} disabled={saving}>
        <ArrowLeft size={16} />{backToSearch ? '返回搜索结果' : '返回'}
      </button>
      <button type="submit" form="book-form" className="btn btn-primary" disabled={saving}>
        {saving ? <Spinner size={16} /> : <BookPlus size={16} />}{saving ? '正在保存…' : '加入书架'}
      </button>
    </>
  ) : (view === 'manual' && !isEdit ? (
    <button type="submit" form="book-form" className="btn btn-primary" disabled={saving}>
      {saving ? <Spinner size={16} /> : <BookPlus size={16} />}{saving ? '正在保存…' : '加入书架'}
    </button>
  ) : (isEdit && view === 'form' ? (
    <>
      <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>取消</button>
      <button type="submit" form="book-form" className="btn btn-primary" disabled={saving}>
        {saving ? <Spinner size={16} /> : <CheckCircle2 size={16} />}{saving ? '正在保存…' : '保存修改'}
      </button>
    </>
  ) : null));

  return (
    <Modal open={open} onClose={saving ? undefined : () => { stopScan(); onClose?.(); }} title={title} subtitle={subtitle} size="lg" footer={footer}>
      {!isEdit && view !== 'form' && (
        <div className="entry-tabs">
          <button type="button" className={tab === 'scan' ? 'active' : ''} onClick={() => switchTab('scan')}><ScanBarcode size={17} />扫码录入</button>
          <button type="button" className={tab === 'search' ? 'active' : ''} onClick={() => switchTab('search')}><Search size={17} />搜索图书</button>
          <button type="button" className={tab === 'manual' ? 'active' : ''} onClick={() => switchTab('manual')}><PenLine size={17} />手动录入</button>
        </div>
      )}

      {/* ---------------- 扫码 ---------------- */}
      {view === 'scan' && !isEdit && (
        <div className="scan-layout">
          <div className={`camera-box ${scanning ? 'is-scanning' : ''}`}>
            <video ref={videoRef} muted playsInline />
            {!scanning && (
              <div className="camera-placeholder">
                <div className="camera-icon"><Camera size={28} /></div>
                <strong>用摄像头扫描图书条形码</strong>
                <p>把书背面的 ISBN 条形码对准镜头，保持清晰、光线充足</p>
                <button type="button" className="btn btn-cream" onClick={() => startScan()}><Camera size={16} />开启摄像头扫码</button>
              </div>
            )}
            {scanning && (
              <>
                <div className="scan-frame"><span className="scan-line" /></div>
                <div className="camera-controls">
                  {devices.length > 1 && (
                    <select value={deviceId} onChange={(e) => { setDeviceId(e.target.value); startScan(e.target.value); }}>
                      {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `摄像头 ${i + 1}`}</option>)}
                    </select>
                  )}
                  <button type="button" className="btn btn-cream btn-sm" onClick={stopScan}><CameraOff size={15} />停止扫码</button>
                </div>
              </>
            )}
          </div>
          <div className="scan-side">
            <div className="scan-tip-card">
              <span className="eyebrow">方式一 · 摄像头</span>
              <p>手机或电脑的摄像头都可以。扫到条形码后会自动查询，不需要手动输入。</p>
            </div>
            <div className="scan-tip-card">
              <span className="eyebrow">方式二 · 扫码枪</span>
              <p>USB / 蓝牙扫码枪对着书背扫一下，光标保持在下方的输入框里即可。</p>
            </div>
            <form className="isbn-form" onSubmit={(e) => { e.preventDefault(); handleLookup(isbnInput); }}>
              <label className="field-label" htmlFor="isbn-input">ISBN 书号 <em>支持 10 位或 13 位</em></label>
              <div className="input-action">
                <input
                  id="isbn-input" ref={isbnRef} className="input input-lg" inputMode="numeric" autoComplete="off"
                  placeholder="例如 9787506365437" value={isbnInput}
                  onChange={(e) => setIsbnInput(e.target.value)}
                  disabled={lookupLoading}
                />
                <button type="submit" className="btn btn-primary" disabled={lookupLoading || !isbnInput.trim()}>
                  {lookupLoading ? <Spinner size={16} /> : <Sparkles size={16} />}{lookupLoading ? '查询中…' : '查询并录入'}
                </button>
              </div>
            </form>
            {scanError && <div className="inline-alert warn"><AlertCircle size={16} /><span>{scanError}</span></div>}
            {lookupLoading && (
              <div className="lookup-loading">
                <Spinner size={18} />
                <div><strong>正在查找图书信息…</strong><span>同时查询豆瓣读书、NeoDB、Open Library 与 Google Books，通常几秒内完成</span></div>
              </div>
            )}
            {providers.length > 0 && <ProviderPills providers={providers} />}
            {notFound && (
              <div className="inline-alert warn">
                <AlertCircle size={17} />
                <div>
                  <strong>{notFound.message}</strong>
                  {notFound.providers?.length > 0 && <ProviderPills providers={notFound.providers} />}
                  <div className="alert-actions">
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => { setDraft({ ...EMPTY_DRAFT, isbn: notFound.isbn || '' }); setCoverPreview(''); setBackToSearch(false); setView('form'); }}>手动补充信息</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => handleLookup(isbnInput)}><RefreshCw size={14} />重试</button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------------- 搜索 ---------------- */}
      {view === 'search' && !isEdit && (
        <div className="search-pane">
          <form className="search-bar-lg" onSubmit={handleSearch}>
            <Search size={18} />
            <input autoFocus placeholder="输入书名、作者，或 ISBN…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
            <button type="submit" className="btn btn-primary" disabled={searchLoading || !searchQuery.trim()}>{searchLoading ? <Spinner size={16} /> : null}{searchLoading ? '搜索中…' : '搜索'}</button>
          </form>
          {searchLoading && <div className="lookup-loading"><Spinner size={18} /><div><strong>正在翻找书目…</strong><span>豆瓣读书 · NeoDB · Open Library · Google Books</span></div></div>}
          {!searchLoading && searchResults && (
            <>
              <div className="search-meta">
                <span>找到 {searchResults.length} 个结果</span>
                <ProviderPills providers={searchProviders} />
              </div>
              {searchResults.length === 0 ? (
                <div className="search-empty">
                  <p>没有找到匹配的图书。可以换个关键词，或切换到「手动录入」。</p>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => switchTab('manual')}><PenLine size={15} />手动录入</button>
                </div>
              ) : (
                <div className="search-results">
                  {searchResults.map((r, i) => (
                    <div className="search-result" key={`${r.source}-${r.isbn || r.title}-${i}`}>
                      <BookCover book={{ title: r.title, authors: r.authors, cover_endpoint: r.cover_url }} className="search-cover" />
                      <div className="search-info">
                        <strong>{r.title}</strong>
                        {r.subtitle && <span className="search-sub">{r.subtitle}</span>}
                        <span className="search-line">{r.authors || '作者未知'}</span>
                        <span className="search-line muted">{[r.publisher, r.published_date].filter(Boolean).join(' · ') || '出版信息未知'}{r.isbn ? ` · ${r.isbn}` : ''}</span>
                        <span className="search-source">{sourceLabel(r.source)}</span>
                      </div>
                      {r.existingBookId
                        ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => chooseResult(r)}><CheckCircle2 size={15} />已在书架</button>
                        : <button type="button" className="btn btn-outline btn-sm" onClick={() => chooseResult(r)}>选用<ArrowLeft size={14} style={{ transform: 'rotate(180deg)' }} /></button>}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {!searchLoading && !searchResults && (
            <div className="search-hints">
              <span className="eyebrow">试试这些</span>
              <div className="hint-chips">
                {['活着 余华', '三体 刘慈欣', '人类简史', '夏洛的网', '9787506365437'].map((h) => (
                  <button type="button" key={h} onClick={() => { setSearchQuery(h); }}>{h}</button>
                ))}
              </div>
              <p className="muted-note">搜索结果来自公开书目服务，可能因网络情况出现差异；找不到时随时可以手动录入。</p>
            </div>
          )}
        </div>
      )}

      {/* ---------------- 已存在 ---------------- */}
      {view === 'existing' && existingBook && (
        <div className="existing-pane">
          <BookCover book={{ title: existingBook.title, authors: existingBook.authors, cover_endpoint: existingBook.cover_url || `/api/books/${existingBook.id}/cover` }} className="existing-cover" />
          <div className="existing-info">
            <span className="eyebrow">书架上已有这本书</span>
            <h4>《{existingBook.title}》</h4>
            <p>{existingBook.authors || '作者未知'}{existingBook.publisher ? ` · ${existingBook.publisher}` : ''}</p>
            <p className="muted-note">同一 ISBN 只需要收藏一次。你可以直接查看它，或在图书详情页为不同的家人开始阅读、记录阅读次数。</p>
            <div className="existing-actions">
              <button type="button" className="btn btn-primary" onClick={openExisting}>查看这本书</button>
              <button type="button" className="btn btn-ghost" onClick={() => { setExistingBook(null); if (isEdit) onClose?.(); else setView(tab); }}>返回</button>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- 表单 ---------------- */}
      {isFormView && (
        <form id="book-form" className="book-form" onSubmit={handleSubmit}>
          {providers.length > 0 && (
            <div className="form-providers">
              <span>本次查询：</span>
              <ProviderPills providers={providers} />
            </div>
          )}
          {formError && <div className="inline-alert error"><AlertCircle size={16} /><span>{formError}</span></div>}
          <div className="book-form-grid">
            <div className="cover-col">
              <div className="cover-preview">
                {coverPreview && !coverPreviewError
                  ? <img src={coverPreview} alt="封面预览" onError={() => setCoverPreviewError(true)} />
                  : null}
                <div className={`cover-preview-fallback ${coverPreview && !coverPreviewError ? '' : 'show'}`}><span>{draft.title || '封面'}</span><em>{draft.authors || '上传或粘贴封面链接'}</em></div>
              </div>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={handleCoverFile} />
              <button type="button" className="btn btn-outline btn-sm btn-block" onClick={() => fileRef.current?.click()} disabled={coverUploading}>
                {coverUploading ? <Spinner size={14} /> : <Upload size={14} />}{coverUploading ? '读取中…' : '上传封面图片'}
              </button>
              <div className="cover-url-field">
                <LinkIcon size={14} />
                <input placeholder="或粘贴封面图片 URL" value={draft.cover_url} onChange={(e) => handleCoverUrlChange(e.target.value)} />
              </div>
              {coverPreview && (
                <button type="button" className="link-btn muted" onClick={clearCover}><X size={13} />移除封面（使用自动生成的封面）</button>
              )}
              <p className="cover-hint">封面会保存到本地，离线也能查看。</p>
            </div>

            <div className="fields-col">
              <div className="form-grid">
                <div className="form-section-title span-2">书目信息</div>
                <Field label="书名" required className="span-2"><input className="input" value={draft.title} onChange={(e) => setField('title', e.target.value)} placeholder="例如：活着" /></Field>
                <Field label="副标题" className="span-2"><input className="input" value={draft.subtitle} onChange={(e) => setField('subtitle', e.target.value)} placeholder="没有可留空" /></Field>
                <Field label="原著名 / 原文书名" className="span-2"><input className="input" value={draft.orig_title} onChange={(e) => setField('orig_title', e.target.value)} placeholder="如 To Live / 原文标题" /></Field>
                <Field label="作者"><input className="input" value={draft.authors} onChange={(e) => setField('authors', e.target.value)} placeholder="多位作者用 / 分隔" /></Field>
                <Field label="译者"><input className="input" value={draft.translators} onChange={(e) => setField('translators', e.target.value)} placeholder="没有可留空" /></Field>

                <div className="form-section-title span-2">作者与系列档案</div>
                <div className="span-2 author-hint-row">
                  <button type="button" className="btn btn-outline btn-sm" onClick={inferAuthor}><Sparkles size={14} />根据作者名补全国家与年代</button>
                </div>
                <Field label="作者国家 / 地区"><input className="input" value={draft.author_country} onChange={(e) => setField('author_country', e.target.value)} placeholder="如 中国 / 日本" /></Field>
                <Field label="作者年代"><input className="input" value={draft.author_era} onChange={(e) => setField('author_era', e.target.value)} placeholder="如 当代 / 唐代 / 20世纪" /></Field>
                <Field label="作者生年"><input className="input" value={draft.author_birth} onChange={(e) => setField('author_birth', e.target.value)} placeholder="如 1960" /></Field>
                <Field label="作者卒年"><input className="input" value={draft.author_death} onChange={(e) => setField('author_death', e.target.value)} placeholder="在世可留空" /></Field>
                <Field label="出版社"><input className="input" value={draft.publisher} onChange={(e) => setField('publisher', e.target.value)} /></Field>
                <Field label="出版日期"><input className="input" value={draft.published_date} onChange={(e) => setField('published_date', e.target.value)} placeholder="如 2012-08" /></Field>
                <Field label="页数"><input className="input" type="number" min="1" value={draft.pages} onChange={(e) => setField('pages', e.target.value)} placeholder="如 191" /></Field>
                <Field label="字数" hint="支持“19.5万”写法"><input className="input" value={draft.word_count} onChange={(e) => setField('word_count', e.target.value)} placeholder="如 195000 或 19.5万字" /></Field>
                <Field label="定价原文"><input className="input" value={draft.price} onChange={(e) => setField('price', e.target.value)} placeholder="如 CNY 20.00（书目原始信息）" /></Field>
                <Field label="定价（元）" hint="用于计算折扣"><input className="input" type="number" min="0" step="0.01" value={draft.list_price} onChange={(e) => setField('list_price', e.target.value)} placeholder="如 39.80" /></Field>
                <Field label="装帧"><input className="input" value={draft.binding} onChange={(e) => setField('binding', e.target.value)} placeholder="平装 / 精装" /></Field>
                <Field label="丛书 / 系列"><input className="input" value={draft.series} onChange={(e) => setField('series', e.target.value)} /></Field>
                <Field label="系列序号"><input className="input" value={draft.series_no} onChange={(e) => setField('series_no', e.target.value)} placeholder="如 第 1 册 / 上卷" /></Field>
                <Field label="语言"><input className="input" value={draft.language} onChange={(e) => setField('language', e.target.value)} placeholder="中文" /></Field>
                <Field label="细分类">
                  <input className="input" list="category-list" value={draft.category} onChange={(e) => setField('category', e.target.value)} placeholder="如：中国当代小说 / 绘本 / 科普…" />
                </Field>
                <Field label="风格 / 体裁">
                  <input className="input" list="genre-list" value={draft.genre} onChange={(e) => setField('genre', e.target.value)} placeholder="如：写实主义 / 童话 / 随笔…" />
                </Field>
                <Field label="ISBN"><input className="input" value={draft.isbn} onChange={(e) => setField('isbn', e.target.value)} placeholder="没有可留空" /></Field>
                <Field label="馆藏位置"><input className="input" list="location-list" value={draft.location} onChange={(e) => setField('location', e.target.value)} placeholder="如：客厅书架 · 第二层" /></Field>
                <Field label="标签" hint="用逗号分隔" className="span-2"><input className="input" value={draft.tags} onChange={(e) => setField('tags', e.target.value)} placeholder="经典, 亲子共读, 想重读" /></Field>

                <div className="form-section-title span-2">购置与收藏档案</div>
                <Field label="实付金额" hint="实际花出去的钱"><input className="input" type="number" min="0" step="0.01" value={draft.purchase_price} onChange={(e) => setField('purchase_price', e.target.value)} placeholder="如 23.90" /></Field>
                <Field label="购买渠道">
                  <input className="input" list="purchase-channel-list" value={draft.purchase_channel} onChange={(e) => setField('purchase_channel', e.target.value)} placeholder="京东 / 当当 / 多抓鱼 / 书店…" />
                </Field>
                <Field label="购买日期"><input className="input" type="date" value={draft.purchase_date} onChange={(e) => setField('purchase_date', e.target.value)} /></Field>
                <Field label="币种">
                  <select className="input select" value={draft.currency} onChange={(e) => setField('currency', e.target.value)}>
                    <option value="CNY">人民币 CNY</option><option value="USD">美元 USD</option><option value="HKD">港币 HKD</option><option value="EUR">欧元 EUR</option><option value="JPY">日元 JPY</option>
                  </select>
                </Field>
                <Field label="拥有方式">
                  <select className="input select" value={draft.ownership} onChange={(e) => setField('ownership', e.target.value)}>
                    {Object.entries(OWNERSHIP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Field>
                <Field label="复本册数" hint="同一版本买了几本"><input className="input" type="number" min="1" max="99" value={draft.copy_count} onChange={(e) => setField('copy_count', e.target.value)} /></Field>
                {(draft.list_price !== '' && draft.purchase_price !== '' && Number(draft.list_price) > 0) && (
                  <div className="span-2 discount-preview">
                    折扣约 <strong>{(Math.round((Number(draft.purchase_price) / Number(draft.list_price)) * 100) / 10)} 折</strong>
                    ，实付 {formatMoney(Number(draft.purchase_price), draft.currency)}
                  </div>
                )}

                <div className="form-section-title span-2">书架状态与适读年龄</div>
                <Field label="书架归属" hint="想读清单不计入在架藏书">
                  <select className="input select" value={draft.shelf_state} onChange={(e) => setField('shelf_state', e.target.value)}>
                    {['shelf', 'wishlist', 'archived'].map((k) => <option key={k} value={k}>{SHELF_STATE_LABEL[k]}</option>)}
                  </select>
                </Field>
                <Field label="适读年龄" hint="用于子女适龄匹配" className="span-2">
                  <div className="age-range-input">
                    <input className="input" type="number" min="0" max="120" placeholder="最小" value={draft.age_min} onChange={(e) => setField('age_min', e.target.value)} />
                    <span>–</span>
                    <input className="input" type="number" min="0" max="120" placeholder="最大" value={draft.age_max} onChange={(e) => setField('age_max', e.target.value)} />
                  </div>
                  {vocab.ageBands?.length > 0 && (
                    <div className="age-band-chips">
                      {vocab.ageBands.map((b) => <button type="button" key={b.key} onClick={() => applyAgeBand(b)}>{b.label.split(' · ')[0]}</button>)}
                    </div>
                  )}
                </Field>

                <div className="form-section-title span-2">多维分类与自定义字段</div>
                <div className="span-2 taxonomy-book-section">
                  <div className="taxonomy-book-label"><strong>自定义分类</strong><span>可多选，一本书可归入多个分类</span></div>
                  <div className="taxonomy-chip-list">
                    {(vocab.customCategories || []).map((c) => {
                      const active = (draft.custom_category_ids || []).includes(c.id);
                      return (
                        <button type="button" key={c.id} className={`taxonomy-chip ${active ? 'active' : ''}`} onClick={() => toggleCustomCategory(c.id)}>
                          <i style={{ background: c.color || '#B4532A' }} />{c.name}
                        </button>
                      );
                    })}
                    {(vocab.customCategories || []).length === 0 && <span className="muted-note">还没有自定义分类，可在下方直接新建一个。</span>}
                  </div>
                  <div className="quick-cat-row">
                    <input className="input" value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="快速新建自定义分类…" maxLength={40} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); quickCreateCategory(); } }} />
                    <button type="button" className="btn btn-outline btn-sm" onClick={quickCreateCategory} disabled={creatingCat || !newCatName.trim()}>{creatingCat ? <Spinner size={14} /> : <Plus size={14} />}新建并勾选</button>
                  </div>
                  {(vocab.customFields || []).length > 0 && (
                    <div className="custom-fields-box">
                      <div className="taxonomy-book-label"><strong>自定义字段</strong><span>按自家需要补充的额外信息</span></div>
                      <div className="form-grid">
                        {vocab.customFields.map((f) => (
                          <Field key={f.id} label={f.label || f.name}>
                            {f.type === 'select' ? (
                              <select className="input select" value={(draft.custom_fields || {})[f.name] || ''} onChange={(e) => setCustomFieldValue(f.name, e.target.value)}>
                                <option value="">未填写</option>
                                {(f.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
                              </select>
                            ) : (
                              <input className="input" type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={(draft.custom_fields || {})[f.name] || ''} onChange={(e) => setCustomFieldValue(f.name, e.target.value)} placeholder={f.label || f.name} />
                            )}
                          </Field>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <Field label="内容简介" className="span-2"><textarea className="input textarea" rows="4" value={draft.description} onChange={(e) => setField('description', e.target.value)} placeholder="这本书讲了什么？" /></Field>
                <Field label="私人备注" className="span-2"><textarea className="input textarea" rows="2" value={draft.notes} onChange={(e) => setField('notes', e.target.value)} placeholder="什么时候买的、送给谁、关于这本书的故事…" /></Field>
              </div>
              <datalist id="purchase-channel-list">{PURCHASE_CHANNELS.map((c) => <option key={c} value={c} />)}</datalist>
              <datalist id="category-list">{(vocab.categories || DEFAULT_CATEGORIES).map((c) => <option key={c} value={c} />)}</datalist>
              <datalist id="genre-list">{(vocab.genres || []).map((g) => <option key={g} value={g} />)}</datalist>
              <datalist id="location-list">{['客厅书架', '书房', '卧室床头', '儿童房书架', '书房 · 工作台', '书房 · 典藏区', '储物间'].map((c) => <option key={c} value={c} />)}</datalist>
              <div className="form-source-line">
                <Tag tone="muted">信息来源：{sourceLabel(draft.source)}</Tag>
                {draft.external_rating ? <Tag tone="gold">外部评分 {draft.external_rating}{Number(draft.external_rating) > 5 ? '/10' : '/5'}</Tag> : null}
                {draft.isbn ? <Tag tone="muted">ISBN {draft.isbn}</Tag> : null}
              </div>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
