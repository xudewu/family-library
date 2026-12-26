import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import {
  ScanBarcode, Camera, CameraOff, CheckCircle2, AlertCircle, Search, BookPlus,
  ArrowLeft, Plus, History, KeyRound, RefreshCw, Sparkles, Wand2, ImagePlus, Loader2, X,
} from 'lucide-react';

const CODE_KEY = 'fl_mobile_code';

const EMPTY_DRAFT = {
  isbn: '', title: '', subtitle: '', orig_title: '', authors: '', author_country: '', author_era: '',
  author_birth: '', author_death: '', translators: '', publisher: '', publish_place: '', published_date: '',
  pages: '', word_count: '', price: '', list_price: '', purchase_price: '', purchase_date: '', purchase_channel: '',
  currency: 'CNY', binding: '', series: '', series_no: '', language: '', category: '', genre: '', location: '', tags: '',
  description: '', notes: '', cover_url: '', shelf_state: 'shelf', ownership: 'owned', copy_count: '1', age_min: '', age_max: '',
  source: 'manual', source_url: '', external_rating: '', external_rating_count: '', extra: {},
  custom_category_ids: [], custom_fields: {},
};

const PROVIDER_LABEL = { neodb: 'NeoDB', google: 'Google Books', openlibrary: 'Open Library' };
const SHELF_LABEL = { shelf: '在架藏书', wishlist: '想读清单', archived: '已归档' };
const PURCHASE_CHANNELS = ['京东', '当当', '淘宝', '拼多多', '多抓鱼', '孔夫子旧书网', '新华书店', '实体书店', '朋友赠送', '其他'];
const COUNTRIES = ['中国', '日本', '英国', '美国', '法国', '德国', '俄国', '丹麦', '意大利', '西班牙', '以色列', '印度', '韩国', '加拿大', '澳大利亚', '其他'];
const ERAS = ['先秦', '汉代', '唐代', '宋代', '元末明初', '明代', '清代', '近现代', '19世纪', '20世纪', '当代', '其他'];
const CATEGORIES = ['文学', '科幻', '历史', '儿童', '技术', '心理', '哲学', '传记', '社科', '艺术', '经管', '科普', '诗歌', '散文', '推理', '其他'];

function draftFromMeta(book, overrides = {}) {
  return {
    ...EMPTY_DRAFT,
    ...book,
    pages: book.pages == null ? '' : String(book.pages),
    word_count: book.word_count == null ? '' : String(book.word_count),
    list_price: book.list_price == null ? '' : String(book.list_price),
    purchase_price: book.purchase_price == null ? '' : String(book.purchase_price),
    copy_count: book.copy_count == null ? '1' : String(book.copy_count),
    age_min: book.age_min == null ? '' : String(book.age_min),
    age_max: book.age_max == null ? '' : String(book.age_max),
    external_rating: book.external_rating == null ? '' : String(book.external_rating),
    external_rating_count: book.external_rating_count == null ? '' : String(book.external_rating_count),
    tags: Array.isArray(book.tags) ? book.tags.join(', ') : (book.tags || ''),
    extra: book.extra || {},
    custom_category_ids: Array.isArray(book.custom_category_ids) ? book.custom_category_ids : (book.custom_categories || []).map((c) => c.id),
    custom_fields: book.custom_fields || {},
    ...overrides,
  };
}

function coverUrl(book) {
  if (!book) return '';
  return book.cover_endpoint || book.cover_url || '';
}

export default function MobileScan() {
  const [stage, setStage] = useState('pair');
  const [code, setCode] = useState(() => localStorage.getItem(CODE_KEY) || '');
  const [pairInput, setPairInput] = useState('');
  const [familyName, setFamilyName] = useState('我们的家');
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [toast, setToast] = useState(null);
  const [isbnInput, setIsbnInput] = useState('');
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [providers, setProviders] = useState([]);
  const [existing, setExisting] = useState(null);
  const [editId, setEditId] = useState(null);
  const [coverData, setCoverData] = useState(null);
  const [coverPreview, setCoverPreview] = useState('');
  const [recent, setRecent] = useState(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [hintBusy, setHintBusy] = useState(false);
  const [vocab, setVocab] = useState({ categories: CATEGORIES, genres: [], ageBands: [], customCategories: [], customFields: [] });

  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const readerRef = useRef(null);
  const lastCodeRef = useRef({ text: '', ts: 0 });
  const pendingStopRef = useRef(false);
  const fileRef = useRef(null);
  const toastTimerRef = useRef(null);
  const handlerRef = useRef(null);
  const stageRef = useRef(stage);
  stageRef.current = stage;

  const showToast = useCallback((text, kind = 'success') => {
    setToast({ text, kind });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const request = useCallback(async (path, { method = 'GET', body, noAuth = false } = {}) => {
    const opts = { method, headers: {} };
    if (!noAuth && code) opts.headers['x-pair-code'] = code;
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(`/api${path}`, opts);
    } catch {
      throw new Error('连不上家里的电脑，请确认软件正在运行、手机与电脑在同一 WiFi');
    }
    let data = {};
    try { data = await res.json(); } catch { data = {}; }
    if (res.status === 401 && data.code === 'PAIR_REQUIRED') {
      localStorage.removeItem(CODE_KEY);
      setCode('');
      setCameraOn(false);
      setStage('pair');
      throw new Error('配对码已失效，请重新输入电脑上的 6 位配对码');
    }
    if (!res.ok) {
      const err = new Error(data.error || `请求失败（${res.status}）`);
      err.status = res.status;
      err.code = data.code;
      err.data = data;
      throw err;
    }
    return data;
  }, [code]);

  const stopCamera = useCallback(() => {
    pendingStopRef.current = true;
    try { controlsRef.current?.stop(); } catch { /* ignore */ }
    controlsRef.current = null;
    pendingStopRef.current = false;
    setCameraOn(false);
  }, []);

  useEffect(() => () => {
    try { controlsRef.current?.stop(); } catch { /* ignore */ }
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  // 已有配对码时自动校验并进入扫码页
  useEffect(() => {
    if (!code) return;
    let alive = true;
    request('/mobile/pair', { method: 'POST', body: { code }, noAuth: true })
      .then((d) => {
        if (!alive) return;
        setFamilyName(d.familyName || '我们的家');
        setStage('scan');
      })
      .catch(() => { /* 配对页会显示错误 */ });
    return () => { alive = false; };
  }, [code, request]);

  // 配对成功后加载系统词表与自定义分类/字段
  useEffect(() => {
    if (!code || stage === 'pair') return;
    request('/taxonomy').then((d) => setVocab({
      categories: d.categories?.length ? d.categories : CATEGORIES,
      genres: d.genres || [],
      ageBands: d.ageBands || [],
      customCategories: d.customCategories || [],
      customFields: d.customFields || [],
    })).catch(() => { /* 保留默认词表 */ });
  }, [code, stage, request]);

  const startCamera = useCallback(async (preferredId) => {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('当前浏览器不支持相机，请改用系统浏览器（Chrome / Safari）打开，或手动输入 ISBN。');
      return;
    }
    stopCamera();
    try {
      const reader = readerRef.current || new BrowserMultiFormatReader();
      readerRef.current = reader;
      const target = preferredId || deviceId;
      const constraints = {
        video: target ? { deviceId: { exact: target }, width: { ideal: 1280 } } : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
        audio: false,
      };
      const controls = await reader.decodeFromConstraints(constraints, videoRef.current, (result) => {
        if (!result) return;
        const text = result.getText();
        const now = Date.now();
        if (lastCodeRef.current.text === text && now - lastCodeRef.current.ts < 3500) return;
        lastCodeRef.current = { text, ts: now };
        stopCamera();
        handlerRef.current?.(text);
      });
      controlsRef.current = controls;
      if (pendingStopRef.current || stageRef.current !== 'scan') {
        try { controls.stop(); } catch { /* ignore */ }
        controlsRef.current = null;
        return;
      }
      setCameraOn(true);
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        const cams = list.filter((d) => d.kind === 'videoinput');
        setDevices(cams);
        if (!target && cams[0]?.deviceId) setDeviceId(cams[0].deviceId);
      } catch { /* ignore */ }
    } catch (err) {
      setCameraOn(false);
      const name = err?.name || '';
      let msg = '无法打开相机，请检查相机权限，或手动输入 ISBN。';
      if (name === 'NotAllowedError' || name === 'SecurityError') msg = '相机权限被拒绝。请在浏览器设置中允许使用相机，或手动输入 ISBN。';
      else if (name === 'NotFoundError' || name === 'OverconstrainedError') msg = '没有找到可用相机，请手动输入 ISBN。';
      else if (name === 'NotReadableError') msg = '相机正被其他应用占用，请关闭后再试。';
      setCameraError(msg);
    }
  }, [deviceId, stopCamera]);

  const handleBarcode = useCallback(async (raw) => {
    const value = String(raw || '').trim();
    if (!value) return;
    setIsbnInput(value);
    setBusy(true);
    setStatusText('正在核对这本书是否已有记录…');
    setFormError('');
    try {
      const chk = await request(`/books/check-isbn?isbn=${encodeURIComponent(value)}`);
      if (chk.exists) {
        setExisting(chk.book);
        setEditId(null);
        setStage('existing');
        return;
      }
      setStatusText('正在从 NeoDB、Open Library 与 Google Books 查找书目…');
      let meta;
      try {
        meta = await request(`/metadata/isbn/${encodeURIComponent(chk.isbn)}`);
      } catch {
        meta = { found: false, isbn: chk.isbn, book: null, providers: [] };
      }
      setProviders(meta.providers || []);
      if (meta.found && meta.book) {
        setDraft(draftFromMeta(meta.book, { isbn: meta.isbn || chk.isbn, source: meta.book.source || 'neodb' }));
        setCoverPreview(meta.book.cover_url || '');
      } else {
        setDraft(draftFromMeta({ isbn: chk.isbn, source: 'manual' }));
        setCoverPreview('');
      }
      setCoverData(null);
      setEditId(null);
      setExisting(null);
      setStage('form');
    } catch (err) {
      showToast(err.message || '识别失败，请重试', 'error');
    } finally {
      setBusy(false);
      setStatusText('');
    }
  }, [request, showToast]);

  handlerRef.current = handleBarcode;

  const handlePair = async (e) => {
    e.preventDefault();
    const v = pairInput.trim();
    if (!/^\d{6}$/.test(v)) { showToast('请输入电脑屏幕上显示的 6 位配对码', 'error'); return; }
    setBusy(true);
    try {
      const d = await request('/mobile/pair', { method: 'POST', body: { code: v }, noAuth: true });
      localStorage.setItem(CODE_KEY, v);
      setCode(v);
      setFamilyName(d.familyName || '我们的家');
      setStage('scan');
      showToast('已连上家里的电脑', 'success');
    } catch (err) {
      showToast(err.message || '配对失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const setField = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  const toggleCustomCategory = (id) => setDraft((d) => {
    const ids = d.custom_category_ids || [];
    return { ...d, custom_category_ids: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] };
  });
  const setCustomFieldValue = (name, value) => setDraft((d) => ({ ...d, custom_fields: { ...(d.custom_fields || {}), [name]: value } }));

  const inferAuthor = async () => {
    const name = draft.authors.trim();
    if (!name) { showToast('先填写作者名再推断', 'warn'); return; }
    setHintBusy(true);
    try {
      const hint = await request(`/metadata/author-hint?name=${encodeURIComponent(name)}`);
      let filled = 0;
      setDraft((d) => {
        const next = { ...d };
        for (const k of ['author_country', 'author_era', 'author_birth', 'author_death']) {
          if (hint[k] && !next[k]) { next[k] = hint[k]; filled += 1; }
        }
        return next;
      });
      showToast(filled ? `已补全 ${filled} 项作者信息，可继续修改` : '没有找到这位作者的预设信息，可手动填写', filled ? 'success' : 'warn');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setHintBusy(false);
    }
  };

  const handleCoverFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) { showToast('封面图片不能超过 6MB', 'error'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const d = String(reader.result || '');
      setCoverData(d);
      setCoverPreview(d);
      showToast('封面已选好，保存后生效', 'success');
    };
    reader.readAsDataURL(file);
  };

  const submitForm = async () => {
    if (!draft.title.trim()) { setFormError('请填写书名'); return; }
    if (draft.age_min !== '' && draft.age_max !== '' && Number(draft.age_min) > Number(draft.age_max)) {
      setFormError('适读年龄下限不能大于上限'); return;
    }
    setSaving(true);
    setFormError('');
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
    try {
      const res = editId
        ? await request(`/books/${editId}`, { method: 'PUT', body: payload })
        : await request('/books', { method: 'POST', body: payload });
      setScannedCount((n) => n + 1);
      setStage('scan');
      setEditId(null);
      setExisting(null);
      setDraft(EMPTY_DRAFT);
      setCoverData(null);
      setCoverPreview('');
      showToast(editId ? '《' + res.item.title + '》资料已更新' : '《' + res.item.title + '》已加入书架', 'success');
      // 连续扫一摞书：保存后自动重新开启相机
      setTimeout(() => startCamera(), 260);
    } catch (err) {
      if (err.code === 'DUPLICATE_ISBN') {
        const chk = await request(`/books/check-isbn?isbn=${encodeURIComponent(draft.isbn)}`).catch(() => null);
        if (chk?.exists) { setExisting(chk.book); setStage('existing'); }
      }
      setFormError(err.message || '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (book) => {
    setEditId(book.id);
    setDraft(draftFromMeta(book, { tags: Array.isArray(book.tags) ? book.tags.join(', ') : (book.tags_text || book.tags || '') }));
    setCoverPreview(coverUrl(book));
    setCoverData(null);
    setProviders([]);
    setExisting(null);
    setFormError('');
    setStage('form');
  };

  const copyPlusOne = async () => {
    if (!existing) return;
    try {
      const res = await request(`/books/${existing.id}`, { method: 'PUT', body: { copy_count: (existing.copy_count || 1) + 1 } });
      setExisting((x) => ({ ...x, copy_count: res.item.copy_count }));
      showToast(`复本数已更新为 ${res.item.copy_count} 册`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  const loadRecent = async () => {
    setBusy(true);
    try {
      const d = await request('/books');
      const items = (d.items || []).slice().sort((a, b) => b.id - a.id).slice(0, 30);
      setRecent(items);
      setStage('recent');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const backToScan = () => {
    setStage('scan');
    setFormError('');
    setTimeout(() => startCamera(), 120);
  };

  const unbind = () => {
    stopCamera();
    localStorage.removeItem(CODE_KEY);
    setCode('');
    setPairInput('');
    setStage('pair');
  };

  const field = (key, label, props = {}) => (
    <label className="m-field">
      <span>{label}</span>
      <input
        className="m-input"
        value={draft[key] ?? ''}
        onChange={(e) => setField(key, e.target.value)}
        {...props}
      />
    </label>
  );

  return (
    <div className="m-app">
      {toast && <div className={`m-toast ${toast.kind}`} role="status">{toast.text}</div>}

      {stage === 'pair' && (
        <div className="m-center-page">
          <div className="m-brand">
            <div className="m-brand-icon"><ScanBarcode size={28} /></div>
            <h1>家藏书架 · 手机录入</h1>
            <p>扫书背条形码，自动查重、联网补全书目、随时手动补充</p>
          </div>
          <form className="m-card m-pair-card" onSubmit={handlePair}>
            <div className="m-pair-label"><KeyRound size={17} /> 输入电脑上的 6 位配对码</div>
            <input
              className="m-code-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="••••••"
              value={pairInput}
              onChange={(e) => setPairInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
              autoFocus
            />
            <button type="submit" className="m-btn m-btn-primary" disabled={busy || pairInput.length !== 6}>
              {busy ? <Loader2 size={18} className="spin" /> : <CheckCircle2 size={18} />}
              {busy ? '连接中…' : '连接家里的电脑'}
            </button>
            <p className="m-help">配对码显示在电脑端「家藏书架 → 手机扫码录入」中。首次使用需让手机与电脑连接同一个家庭 WiFi。</p>
          </form>
        </div>
      )}

      {stage === 'scan' && (
        <div className="m-scan-page">
          <header className="m-topbar">
            <div className="m-topbar-title"><strong>{familyName}</strong><span>手机扫码录入</span></div>
            <div className="m-topbar-actions">
              <button type="button" className="m-icon-btn" title="最近录入" onClick={loadRecent}><History size={20} /></button>
              <button type="button" className="m-icon-btn" title="更换配对码" onClick={unbind}><KeyRound size={19} /></button>
            </div>
          </header>

          <div className="m-scanner">
            <video ref={videoRef} muted playsInline className={cameraOn ? 'on' : ''} />
            {!cameraOn && (
              <div className="m-camera-idle">
                <div className="m-camera-ring"><ScanBarcode size={40} /></div>
                <strong>把书背面的条形码对准镜头</strong>
                <p>扫到后会自动查重：已收录会提醒你，没收录则联网补全信息</p>
                <button type="button" className="m-btn m-btn-primary m-start-cam" onClick={() => startCamera()}>
                  <Camera size={19} /> 开启相机扫码
                </button>
                {devices.length > 1 && (
                  <select className="m-cam-select" value={deviceId} onChange={(e) => { setDeviceId(e.target.value); startCamera(e.target.value); }}>
                    {devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `摄像头 ${i + 1}`}</option>)}
                  </select>
                )}
              </div>
            )}
            {cameraOn && (
              <>
                <div className="m-scan-frame"><span className="m-scan-line" /></div>
                <div className="m-cam-footer">
                  <span>对准 ISBN 条形码，自动识别</span>
                  <button type="button" className="m-btn m-btn-ghost-light" onClick={stopCamera}><CameraOff size={16} /> 关闭</button>
                </div>
              </>
            )}
          </div>

          {cameraError && <div className="m-alert warn"><AlertCircle size={17} /><span>{cameraError}</span></div>}
          {busy && <div className="m-busy-banner"><Loader2 size={18} className="spin" /><span>{statusText}</span></div>}

          <div className="m-manual-panel">
            <form className="m-manual-form" onSubmit={(e) => { e.preventDefault(); handleBarcode(isbnInput); }}>
              <input
                className="m-input" inputMode="numeric" autoComplete="off" placeholder="也可以手动输入 ISBN 书号"
                value={isbnInput} onChange={(e) => setIsbnInput(e.target.value)} disabled={busy}
              />
              <button type="submit" className="m-btn m-btn-outline" disabled={busy || !isbnInput.trim()}>
                <Search size={17} /> 查询
              </button>
            </form>
            <div className="m-quick-row">
              <button type="button" className="m-quick-btn" onClick={loadRecent}><History size={16} /> 最近录入</button>
              <span className="m-counter">本次已录入 {scannedCount} 本</span>
            </div>
          </div>
        </div>
      )}

      {stage === 'existing' && existing && (
        <div className="m-result-page">
          <div className="m-result-banner exists">
            <CheckCircle2 size={22} />
            <div><strong>这本书已经录过了</strong><span>不用重复添加，可以直接查看、补录或增加复本</span></div>
          </div>
          <div className="m-card m-existing-card">
            <div className="m-existing-top">
              {coverUrl(existing)
                ? <img className="m-book-cover" src={coverUrl(existing)} alt="封面" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                : <div className="m-book-cover placeholder">{existing.title?.slice(0, 6)}</div>}
              <div className="m-existing-info">
                <h3>{existing.title}</h3>
                <p>{existing.authors || '作者未知'}</p>
                <p className="m-muted">{[existing.publisher, existing.published_date].filter(Boolean).join(' · ') || '出版信息未填'}</p>
                <div className="m-tags">
                  <span className="m-tag">{SHELF_LABEL[existing.shelf_state] || existing.shelf_state}</span>
                  <span className="m-tag">{existing.copy_count || 1} 册</span>
                  {existing.reading_count > 0 && <span className="m-tag">读过 {existing.reading_count} 次</span>}
                </div>
                <p className="m-isbn">ISBN {existing.isbn || ''}</p>
              </div>
            </div>
            <div className="m-btn-stack">
              <button type="button" className="m-btn m-btn-primary" onClick={() => openEdit(existing)}><BookPlus size={17} /> 查看与补充资料</button>
              <button type="button" className="m-btn m-btn-outline" onClick={copyPlusOne}><Plus size={17} /> 又买了一本（复本 +1）</button>
              <button type="button" className="m-btn m-btn-ghost" onClick={backToScan}><ScanBarcode size={17} /> 继续扫下一本</button>
            </div>
          </div>
        </div>
      )}

      {stage === 'form' && (
        <div className="m-form-page">
          <header className="m-form-head">
            <button type="button" className="m-icon-btn" onClick={backToScan}><ArrowLeft size={21} /></button>
            <div><strong>{editId ? '补充图书资料' : '确认图书信息'}</strong><span>{editId ? '修改后同步到家里的电脑' : '自动填好了，可再补充细节'}</span></div>
            {providers.length > 0 && <div className="m-providers">{providers.filter((p) => p.status === 'ok').map((p) => <span key={p.id}>{PROVIDER_LABEL[p.id] || p.id}</span>)}</div>}
          </header>

          {formError && <div className="m-alert error"><AlertCircle size={17} /><span>{formError}</span></div>}

          <form id="m-book-form" className="m-form" onSubmit={(e) => { e.preventDefault(); submitForm(); }}>
            <div className="m-card m-form-cover-card">
              <div className="m-cover-thumb">
                {coverPreview ? <img src={coverPreview} alt="封面" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
              </div>
              <div className="m-cover-side">
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={handleCoverFile} />
                <button type="button" className="m-btn m-btn-outline btn-sm" onClick={() => fileRef.current?.click()}><ImagePlus size={15} /> 上传封面</button>
                <span className="m-muted">ISBN {draft.isbn || '未填'}</span>
              </div>
            </div>

            <details className="m-card m-group" open>
              <summary><span>书目信息</span><small>书名、作者、出版</small></summary>
              <div className="m-fields">
                {field('title', '书名 *', { placeholder: '例如：活着', required: true })}
                {field('subtitle', '副标题')}
                {field('orig_title', '原著名 / 原文书名', { placeholder: '如 To Live' })}
                {field('authors', '作者', { placeholder: '多位作者用 / 分隔' })}
                {field('translators', '译者')}
                {field('publisher', '出版社')}
                {field('publish_place', '出版地')}
                {field('published_date', '出版日期', { placeholder: '如 2012-08' })}
                {field('pages', '页数', { inputMode: 'numeric', placeholder: '如 191' })}
                {field('word_count', '字数', { placeholder: '如 19.5万字 或 195000' })}
                {field('price', '定价原文', { placeholder: '如 CNY 20.00' })}
                {field('list_price', '定价（元）', { inputMode: 'decimal', placeholder: '用于计算折扣' })}
                {field('binding', '装帧', { placeholder: '平装 / 精装' })}
                {field('language', '语言', { placeholder: '中文' })}
                <label className="m-field">
                  <span>细分类</span>
                  <input className="m-input" list="m-categories" value={draft.category} onChange={(e) => setField('category', e.target.value)} />
                </label>
                <label className="m-field">
                  <span>风格 / 体裁</span>
                  <input className="m-input" list="m-genres" value={draft.genre} onChange={(e) => setField('genre', e.target.value)} />
                </label>
                <datalist id="m-categories">{vocab.categories.map((c) => <option key={c} value={c} />)}</datalist>
                <datalist id="m-genres">{vocab.genres.map((c) => <option key={c} value={c} />)}</datalist>
                <label className="m-field m-span2">
                  <span>内容简介</span>
                  <textarea className="m-input m-textarea" rows="3" value={draft.description} onChange={(e) => setField('description', e.target.value)} />
                </label>
              </div>
            </details>

            {(vocab.customCategories.length > 0 || vocab.customFields.length > 0) && (
              <details className="m-card m-group" open>
                <summary><span>自定义分类与字段</span><small>按自家习惯归档</small></summary>
                <div className="m-fields">
                  {vocab.customCategories.length > 0 && (
                    <div className="m-span2">
                      <div className="m-sub-label">自定义分类（可多选）</div>
                      <div className="m-chip-list">
                        {vocab.customCategories.map((c) => {
                          const on = (draft.custom_category_ids || []).includes(c.id);
                          return (
                            <button type="button" key={c.id} className={`m-chip ${on ? 'active' : ''}`} onClick={() => toggleCustomCategory(c.id)}>
                              <i style={{ background: c.color || '#B4532A' }} />{c.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {vocab.customFields.map((f) => (
                    <label className="m-field" key={f.id}>
                      <span>{f.label || f.name}</span>
                      {f.type === 'select' ? (
                        <select className="m-input" value={(draft.custom_fields || {})[f.name] || ''} onChange={(e) => setCustomFieldValue(f.name, e.target.value)}>
                          <option value="">未填写</option>
                          {(f.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : (
                        <input className="m-input" type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={(draft.custom_fields || {})[f.name] || ''} onChange={(e) => setCustomFieldValue(f.name, e.target.value)} />
                      )}
                    </label>
                  ))}
                </div>
              </details>
            )}

            <details className="m-card m-group" open>
              <summary><span>作者与系列 · 深度档案</span><small>国家、年代、丛书</small></summary>
              <div className="m-fields">
                <div className="m-span2 m-hint-row">
                  <button type="button" className="m-btn m-btn-soft btn-sm" onClick={inferAuthor} disabled={hintBusy}>
                    {hintBusy ? <Loader2 size={15} className="spin" /> : <Wand2 size={15} />} 根据作者名自动补全国家与年代
                  </button>
                </div>
                <label className="m-field">
                  <span>作者国家 / 地区</span>
                  <input className="m-input" list="m-countries" value={draft.author_country} onChange={(e) => setField('author_country', e.target.value)} placeholder="如 中国 / 日本" />
                </label>
                <label className="m-field">
                  <span>作者年代</span>
                  <input className="m-input" list="m-eras" value={draft.author_era} onChange={(e) => setField('author_era', e.target.value)} placeholder="如 当代 / 唐代 / 20世纪" />
                </label>
                <datalist id="m-countries">{COUNTRIES.map((c) => <option key={c} value={c} />)}</datalist>
                <datalist id="m-eras">{ERAS.map((c) => <option key={c} value={c} />)}</datalist>
                {field('author_birth', '作者生年', { placeholder: '如 1960' })}
                {field('author_death', '作者卒年', { placeholder: '在世可留空' })}
                {field('series', '丛书 / 系列', { placeholder: '如 三体三部曲' })}
                {field('series_no', '系列序号', { placeholder: '如 第 1 册 / 上卷' })}
                {field('location', '馆藏位置', { placeholder: '如 儿童房书架' })}
                <label className="m-field m-span2">
                  <span>私人备注</span>
                  <textarea className="m-input m-textarea" rows="2" value={draft.notes} onChange={(e) => setField('notes', e.target.value)} placeholder="什么时候买的、送给谁、读书故事…" />
                </label>
              </div>
            </details>

            <details className="m-card m-group">
              <summary><span>购置与书架状态</span><small>价格、渠道、适读年龄</small></summary>
              <div className="m-fields">
                {field('purchase_price', '实付金额', { inputMode: 'decimal', placeholder: '如 23.90' })}
                <label className="m-field">
                  <span>购买渠道</span>
                  <input className="m-input" list="m-channels" value={draft.purchase_channel} onChange={(e) => setField('purchase_channel', e.target.value)} placeholder="京东 / 多抓鱼…" />
                </label>
                <datalist id="m-channels">{PURCHASE_CHANNELS.map((c) => <option key={c} value={c} />)}</datalist>
                {field('purchase_date', '购买日期', { type: 'date' })}
                <label className="m-field">
                  <span>书架归属</span>
                  <select className="m-input" value={draft.shelf_state} onChange={(e) => setField('shelf_state', e.target.value)}>
                    {Object.entries(SHELF_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                {field('copy_count', '复本册数', { inputMode: 'numeric' })}
                <div className="m-field">
                  <span>适读年龄（用于子女匹配）</span>
                  <div className="m-age-row">
                    <input className="m-input" inputMode="numeric" placeholder="最小" value={draft.age_min} onChange={(e) => setField('age_min', e.target.value)} />
                    <span>–</span>
                    <input className="m-input" inputMode="numeric" placeholder="最大" value={draft.age_max} onChange={(e) => setField('age_max', e.target.value)} />
                  </div>
                </div>
                {field('tags', '标签（逗号分隔）', { placeholder: '经典, 亲子共读' })}
              </div>
            </details>
          </form>

          <div className="m-sticky-footer">
            <button type="button" className="m-btn m-btn-ghost" onClick={backToScan} disabled={saving}>继续扫码</button>
            <button type="submit" form="m-book-form" className="m-btn m-btn-primary" disabled={saving}>
              {saving ? <Loader2 size={17} className="spin" /> : <BookPlus size={17} />}
              {saving ? '保存中…' : (editId ? '保存修改' : '加入书架')}
            </button>
          </div>
        </div>
      )}

      {stage === 'recent' && (
        <div className="m-form-page">
          <header className="m-form-head">
            <button type="button" className="m-icon-btn" onClick={backToScan}><ArrowLeft size={21} /></button>
            <div><strong>最近录入</strong><span>点击任意一本可继续补充资料</span></div>
            <button type="button" className="m-icon-btn" onClick={loadRecent}><RefreshCw size={18} /></button>
          </header>
          {busy && !recent ? <div className="m-busy-banner"><Loader2 size={18} className="spin" /><span>正在读取书架…</span></div> : null}
          {recent && recent.length === 0 && <div className="m-card m-empty">书架还是空的，快扫第一本书吧</div>}
          {recent && recent.length > 0 && (
            <div className="m-recent-list">
              {recent.map((b) => (
                <button type="button" className="m-recent-item" key={b.id} onClick={() => openEdit(b)}>
                  <div className="m-recent-cover">
                    {coverUrl(b) ? <img src={coverUrl(b)} alt="" /> : <span>{b.title?.slice(0, 3)}</span>}
                  </div>
                  <div className="m-recent-info">
                    <strong>{b.title}</strong>
                    <span>{b.authors || '作者未知'}</span>
                    <span className="m-muted">{[b.publisher, b.author_country, b.published_date].filter(Boolean).join(' · ') || (b.isbn || '无 ISBN')}</span>
                  </div>
                  <span className="m-recent-arrow">补充 ›</span>
                </button>
              ))}
            </div>
          )}
          <div className="m-sticky-footer">
            <button type="button" className="m-btn m-btn-primary" onClick={backToScan}><ScanBarcode size={17} /> 继续扫码录入</button>
          </div>
        </div>
      )}
    </div>
  );
}
