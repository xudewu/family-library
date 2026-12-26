'use strict';

/**
 * 图书元数据级联查询。
 * 设计参考 dgahagan/shelf（AGPL-3.0）的“多来源级联 + 封面管线”思路：
 * 中文 ISBN 优先 NeoDB，其次 Google Books / Open Library；英文 ISBN 顺序相反。
 * 所有来源并行请求、独立超时，单个来源失败不影响其他来源。
 */

const { normalizeISBN, formatISBN } = require('./isbn.cjs');

const UA = 'FamilyShelf/1.0 (+https://github.com/xudewu/family-library; local-first home library)';
const PROVIDER_LABELS = { neodb: 'NeoDB', google: 'Google Books', openlibrary: 'Open Library' };

function isChineseISBN(isbn) {
  return /^97[89](7|957|962|986|988|626)/.test(String(isbn || ''));
}

function toInt(v) {
  if (v == null || v === '') return null;
  const m = String(v).replace(/,/g, '').match(/\d+/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function cleanText(v) {
  return String(v == null ? '' : v)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function joinNames(v) {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : x && x.name)).filter(Boolean).join(' / ');
  return cleanText(v);
}

function mapLanguage(v) {
  const raw = Array.isArray(v) ? v[0] : v;
  const s = String(raw || '').toLowerCase();
  const map = {
    zh: '中文', 'zh-cn': '中文', 'zh-tw': '中文', chi: '中文', zho: '中文', chinese: '中文',
    en: '英文', eng: '英文', english: '英文', ja: '日文', jpn: '日文', japanese: '日文',
    fr: '法文', fre: '法文', fra: '法文', de: '德文', ger: '德文', deu: '德文',
    es: '西班牙文', spa: '西班牙文', ru: '俄文', rus: '俄文', ko: '韩文', kor: '韩文',
  };
  return map[s] || cleanText(raw);
}

function guessCategory(tags, fallback = '') {
  const list = (Array.isArray(tags) ? tags : []).map((t) => String(t));
  const rules = [
    ['科幻', /科幻|science fiction|sci-fi/i],
    ['推理', /推理|悬疑|侦探|mystery|detective/i],
    ['历史', /历史|history|史学/i],
    ['儿童', /儿童|童书|绘本|children|juvenile/i],
    ['心理', /心理|psychology/i],
    ['哲学', /哲学|philosophy/i],
    ['传记', /传记|biography|memoir/i],
    ['技术', /计算机|编程|技术|computer|technology|人工智能|深度学习/i],
    ['经管', /经济|管理|商业|business|economics/i],
    ['艺术', /艺术|art|设计|音乐/i],
    ['社科', /社会|政治|人类学|sociology|anthropology|politics/i],
    ['诗歌', /诗|poetry/i],
    ['散文', /散文|essay/i],
    ['文学', /文学|小说|fiction|novel|literature/i],
  ];
  for (const [name, re] of rules) if (list.some((t) => re.test(t))) return name;
  return cleanText(fallback);
}

function cleanTags(tags) {
  const stop = /^(kindle|ebook|电子书|odds_and_ends|unread|owned|default)$/i;
  const out = [];
  for (const t of Array.isArray(tags) ? tags : []) {
    const s = cleanText(t);
    if (!s || stop.test(s) || /^[0-9]/.test(s) || s.length > 16) continue;
    if (!out.includes(s)) out.push(s);
    if (out.length >= 8) break;
  }
  return out;
}

class ProviderError extends Error {
  constructor(message, kind = 'error', status = 0) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

async function fetchJson(fetchImpl, url, { timeoutMs = 8000, headers = {} } = {}) {
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new ProviderError(timeout ? '请求超时' : '网络不可达', timeout ? 'timeout' : 'network');
  }
  if (res.status === 404) throw new ProviderError('未收录', 'notfound', 404);
  if (res.status === 429) throw new ProviderError('请求过于频繁（配额用尽）', 'quota', 429);
  if (!res.ok) throw new ProviderError(`服务返回 ${res.status}`, 'http', res.status);
  try {
    return await res.json();
  } catch {
    throw new ProviderError('返回内容无法解析', 'parse');
  }
}

/* ------------------------------- NeoDB ------------------------------- */

function mapNeoDB(item) {
  if (!item || typeof item !== 'object') return null;
  const authors = Array.isArray(item.author) ? item.author : [];
  const publishers = Array.isArray(item.publisher) ? item.publisher : [];
  const tags = Array.isArray(item.tags) ? item.tags : [];
  return {
    isbn: normalizeISBN(item.isbn || '').isbn13 || '',
    title: cleanText(item.display_title || item.title),
    subtitle: cleanText(item.subtitle),
    orig_title: cleanText(item.orig_title),
    authors: joinNames(authors),
    translators: joinNames(item.translator || []),
    publisher: cleanText(item.pub_house || publishers[0] || ''),
    publish_place: '',
    published_date: cleanText(item.release_date || (item.pub_year ? String(item.pub_year) : '')),
    pages: toInt(item.pages),
    price: cleanText(item.price),
    binding: cleanText(item.binding),
    series: cleanText(item.series),
    language: mapLanguage(item.language),
    category: guessCategory(tags),
    description: cleanText(item.description || item.brief),
    cover_url: cleanText(item.cover_image_url),
    external_rating: typeof item.rating === 'number' ? item.rating : null,
    external_rating_count: toInt(item.rating_count),
    source: 'neodb',
    source_url: cleanText(item.id || (item.uuid ? `https://neodb.social/book/${item.uuid}` : '')),
    extra: {
      orig_title: cleanText(item.orig_title),
      contents: cleanText(item.contents),
      tags: cleanTags(tags),
      neodb_uuid: item.uuid || '',
      rating_note: typeof item.rating === 'number' ? `NeoDB ${item.rating}/10` : '',
    },
  };
}

async function neodbByISBN(fetchImpl, isbn, opts) {
  const url = `https://neodb.social/api/catalog/search?query=${encodeURIComponent(isbn)}&category=book&page=1`;
  const data = await fetchJson(fetchImpl, url, opts);
  const list = Array.isArray(data && data.data) ? data.data : [];
  const exact = list.find((x) => normalizeISBN(x.isbn || '').isbn13 === isbn);
  const mapped = mapNeoDB(exact);
  if (!mapped) throw new ProviderError('未收录', 'notfound', 404);
  mapped.isbn = isbn;
  return mapped;
}

async function neodbSearch(fetchImpl, query, opts) {
  const url = `https://neodb.social/api/catalog/search?query=${encodeURIComponent(query)}&category=book&page=1`;
  const data = await fetchJson(fetchImpl, url, opts);
  const list = Array.isArray(data && data.data) ? data.data : [];
  return list.slice(0, 10).map(mapNeoDB).filter(Boolean);
}

/* ---------------------------- Open Library ---------------------------- */

function mapOpenLibrary(isbn, item) {
  if (!item || typeof item !== 'object') return null;
  const authors = Array.isArray(item.authors) ? item.authors : [];
  const publishers = Array.isArray(item.publishers) ? item.publishers : [];
  const places = Array.isArray(item.publish_places) ? item.publish_places : [];
  const subjects = Array.isArray(item.subjects) ? item.subjects.map((s) => s && s.name).filter(Boolean) : [];
  const cover = item.cover || {};
  const key = cleanText(item.key || '');
  return {
    isbn: isbn || '',
    title: cleanText(item.title),
    subtitle: cleanText(item.subtitle),
    orig_title: '',
    authors: joinNames(authors),
    translators: '',
    publisher: joinNames(publishers),
    publish_place: joinNames(places),
    published_date: cleanText(item.publish_date),
    pages: toInt(item.number_of_pages || item.pagination),
    price: '',
    binding: '',
    series: '',
    language: mapLanguage(item.language),
    category: guessCategory(subjects),
    description: cleanText(item.description || item.notes || item.by_statement),
    cover_url: cleanText(cover.large || cover.medium || cover.small),
    external_rating: null,
    external_rating_count: null,
    source: 'openlibrary',
    source_url: key ? `https://openlibrary.org${key}` : '',
    extra: {
      subjects: subjects.slice(0, 6),
      openlibrary_key: key,
      identifiers: item.identifiers || {},
    },
  };
}

async function openLibraryByISBN(fetchImpl, isbn, opts) {
  const url = `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`;
  const data = await fetchJson(fetchImpl, url, opts);
  const item = data && data[`ISBN:${isbn}`];
  const mapped = mapOpenLibrary(isbn, item);
  if (!mapped) throw new ProviderError('未收录', 'notfound', 404);
  return mapped;
}

async function openLibrarySearch(fetchImpl, query, opts) {
  const fields = 'key,title,subtitle,author_name,first_publish_year,publisher,isbn,cover_i,language';
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=8&fields=${fields}`;
  const data = await fetchJson(fetchImpl, url, opts);
  const docs = Array.isArray(data && data.docs) ? data.docs : [];
  return docs.map((d) => {
    const isbn = Array.isArray(d.isbn) ? d.isbn.find((x) => /^97[89]\d{10}$/.test(x)) || d.isbn[0] || '' : '';
    return {
      isbn: isbn ? normalizeISBN(isbn).isbn13 || isbn : '',
      title: cleanText(d.title),
      subtitle: cleanText(d.subtitle),
      authors: joinNames(d.author_name || []),
      publisher: joinNames((d.publisher || []).slice(0, 2)),
      published_date: d.first_publish_year ? String(d.first_publish_year) : '',
      pages: null,
      language: mapLanguage(d.language || []),
      category: '',
      description: '',
      cover_url: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : '',
      source: 'openlibrary',
      source_url: d.key ? `https://openlibrary.org${d.key}` : '',
      extra: {},
    };
  }).filter((x) => x.title);
}

/* ---------------------------- Google Books ---------------------------- */

function upgradeGoogleCover(url) {
  if (!url) return '';
  return String(url).replace(/^http:\/\//, 'https://').replace(/&zoom=\d+/, '&zoom=1');
}

function mapGoogle(item) {
  const v = item && item.volumeInfo;
  if (!v) return null;
  const ids = Array.isArray(v.industryIdentifiers) ? v.industryIdentifiers : [];
  const isbn13 = ids.find((x) => x.type === 'ISBN_13')?.identifier || '';
  const isbn10 = ids.find((x) => x.type === 'ISBN_10')?.identifier || '';
  const norm = normalizeISBN(isbn13 || isbn10 || '');
  return {
    isbn: norm.valid ? norm.isbn13 : '',
    title: cleanText(v.title),
    subtitle: cleanText(v.subtitle),
    orig_title: '',
    authors: joinNames(v.authors || []),
    translators: '',
    publisher: cleanText(v.publisher),
    publish_place: '',
    published_date: cleanText(v.publishedDate),
    pages: toInt(v.pageCount),
    price: '',
    binding: '',
    series: '',
    language: mapLanguage(v.language),
    category: guessCategory(v.categories || [], (v.categories || [])[0] || ''),
    description: cleanText(v.description),
    cover_url: upgradeGoogleCover(v.imageLinks?.extraLarge || v.imageLinks?.large || v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || ''),
    external_rating: typeof v.averageRating === 'number' ? v.averageRating : null,
    external_rating_count: toInt(v.ratingsCount),
    source: 'google',
    source_url: cleanText(v.infoLink || (item.id ? `https://books.google.com/books?id=${item.id}` : '')),
    extra: { categories: (v.categories || []).slice(0, 4), google_id: item.id || '' },
  };
}

function googleKeyParam() {
  return process.env.GOOGLE_BOOKS_API_KEY ? `&key=${encodeURIComponent(process.env.GOOGLE_BOOKS_API_KEY)}` : '';
}

async function googleByISBN(fetchImpl, isbn, opts) {
  const url = `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(isbn)}&maxResults=5${googleKeyParam()}`;
  const data = await fetchJson(fetchImpl, url, opts);
  const items = Array.isArray(data && data.items) ? data.items : [];
  if (!items.length) throw new ProviderError('未收录', 'notfound', 404);
  const exact = items.find((it) => {
    const ids = it.volumeInfo?.industryIdentifiers || [];
    return ids.some((x) => normalizeISBN(x.identifier || '').isbn13 === isbn);
  });
  const mapped = mapGoogle(exact);
  if (!mapped) throw new ProviderError('未收录', 'notfound', 404);
  mapped.isbn = isbn;
  return mapped;
}

async function googleSearch(fetchImpl, query, opts) {
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&maxResults=10&printType=books${googleKeyParam()}`;
  const data = await fetchJson(fetchImpl, url, opts);
  const items = Array.isArray(data && data.items) ? data.items : [];
  return items.map(mapGoogle).filter((x) => x && x.title);
}

/* ------------------------------ 合并逻辑 ------------------------------ */

const SCALAR_FIELDS = [
  'title', 'subtitle', 'authors', 'translators', 'publisher', 'publish_place', 'published_date',
  'pages', 'price', 'binding', 'series', 'language', 'category', 'description', 'cover_url',
  'external_rating', 'external_rating_count', 'source_url',
];

function mergeResults(results, order) {
  const bySource = {};
  for (const r of results) if (r) bySource[r.source] = r;
  const ordered = order.map((s) => bySource[s]).filter(Boolean);
  if (!ordered.length) return null;
  const merged = { isbn: ordered[0].isbn || '' };
  for (const field of SCALAR_FIELDS) {
    const hit = ordered.find((r) => r[field] !== '' && r[field] !== null && r[field] !== undefined);
    merged[field] = hit ? hit[field] : (field === 'pages' || field === 'external_rating' || field === 'external_rating_count' ? null : '');
  }
  // 描述优先取中文来源（NeoDB）里最完整的
  const neodb = bySource.neodb;
  if (neodb && neodb.description && neodb.description.length >= 40) merged.description = neodb.description;
  merged.source = ordered[0].source;
  merged.source_url = ordered[0].source_url || '';
  merged.extra = {};
  for (const r of ordered) Object.assign(merged.extra, r.extra || {});
  merged.extra.providers = ordered.map((r) => r.source);
  return merged;
}

async function runProvider(id, fn) {
  try {
    const value = await fn();
    const ok = Array.isArray(value) ? value.length > 0 : Boolean(value);
    return { id, status: ok ? 'ok' : 'empty', message: ok ? (Array.isArray(value) ? `找到 ${value.length} 条` : '已匹配') : '未收录', value };
  } catch (err) {
    const pe = err instanceof ProviderError ? err : new ProviderError('查询失败', 'error');
    return { id, status: pe.kind, message: pe.message, value: null };
  }
}

async function lookupByISBN(rawIsbn, { fetchImpl = fetch, timeoutMs = 7500 } = {}) {
  const norm = normalizeISBN(rawIsbn);
  if (!norm.valid) {
    const err = new Error(norm.reason || 'ISBN 无效');
    err.code = 'INVALID_ISBN';
    err.status = 400;
    throw err;
  }
  const isbn = norm.isbn13;
  const opts = { timeoutMs };
  const tasks = {
    neodb: runProvider('neodb', () => neodbByISBN(fetchImpl, isbn, opts)),
    openlibrary: runProvider('openlibrary', () => openLibraryByISBN(fetchImpl, isbn, opts)),
    google: runProvider('google', () => googleByISBN(fetchImpl, isbn, opts)),
  };
  const keys = Object.keys(tasks);
  const settled = await Promise.all(keys.map((k) => tasks[k]));
  const providers = settled.map(({ value, ...rest }) => rest);
  const order = isChineseISBN(isbn) ? ['neodb', 'google', 'openlibrary'] : ['google', 'openlibrary', 'neodb'];
  const book = mergeResults(settled.map((s) => s.value).filter(Boolean), order);
  if (book) book.isbn = isbn;
  return { found: Boolean(book), isbn, isbn10: norm.isbn10, book, providers };
}

function dedupeKey(item) {
  if (item.isbn) return `i:${item.isbn}`;
  return `t:${String(item.title).toLowerCase().replace(/\s+/g, '')}|${String(item.authors).toLowerCase().slice(0, 12)}`;
}

async function searchBooks(query, { fetchImpl = fetch, timeoutMs = 7500, limit = 14 } = {}) {
  const q = cleanText(query);
  if (!q) return { results: [], providers: [] };
  const opts = { timeoutMs };
  const settled = await Promise.all([
    runProvider('neodb', () => neodbSearch(fetchImpl, q, opts)),
    runProvider('openlibrary', () => openLibrarySearch(fetchImpl, q, opts)),
    runProvider('google', () => googleSearch(fetchImpl, q, opts)),
  ]);
  const providers = settled.map(({ value, ...rest }) => rest);
  const order = ['neodb', 'google', 'openlibrary'];
  const seen = new Set();
  const results = [];
  for (const src of order) {
    const s = settled.find((x) => x.id === src);
    for (const item of s && Array.isArray(s.value) ? s.value : []) {
      const k = dedupeKey(item);
      if (seen.has(k)) continue;
      seen.add(k);
      results.push(item);
      if (results.length >= limit) break;
    }
    if (results.length >= limit) break;
  }
  return { results, providers };
}

/* ------------------------------ 封面下载 ------------------------------ */

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '::1' || h === '[::1]' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return false;
}

function extFromContentType(ct) {
  const s = String(ct || '').toLowerCase();
  if (s.includes('image/png')) return '.png';
  if (s.includes('image/webp')) return '.webp';
  if (s.includes('image/gif')) return '.gif';
  if (s.includes('image/svg')) return '.svg';
  return '.jpg';
}

/**
 * 尝试把远程封面保存到本地。返回文件名或 null（失败不抛错）。
 * @param {string} url
 * @param {string} coversDir
 * @param {string} prefix
 */
async function downloadCover(url, coversDir, prefix, { fetchImpl = fetch, timeoutMs = 9000 } = {}) {
  if (!url) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || isPrivateHost(u.hostname)) return null;
  const fs = require('node:fs');
  const path = require('node:path');
  const headersList = [
    { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
    { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36', Accept: 'image/avif,image/webp,image/*,*/*;q=0.8', Referer: `${u.protocol}//${u.host}/` },
  ];
  for (const headers of headersList) {
    try {
      const res = await fetchImpl(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) continue;
      const ct = res.headers.get('content-type') || '';
      if (ct && !/^image\//i.test(ct) && !/octet-stream/i.test(ct)) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500 || buf.length > 8 * 1024 * 1024) continue;
      const ext = extFromContentType(ct);
      if (ext === '.svg') continue; // 不接受远程 SVG，避免脚本风险
      const filename = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`;
      fs.mkdirSync(coversDir, { recursive: true });
      fs.writeFileSync(path.join(coversDir, filename), buf);
      return filename;
    } catch {
      // 尝试下一组请求头
    }
  }
  return null;
}

module.exports = {
  PROVIDER_LABELS,
  lookupByISBN,
  searchBooks,
  downloadCover,
  mapNeoDB,
  mapOpenLibrary,
  mapGoogle,
  mergeResults,
  isChineseISBN,
  cleanTags,
  guessCategory,
  mapLanguage,
  formatISBN,
};
