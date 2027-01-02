'use strict';

/**
 * 图书元数据级联查询。
 * 设计参考 dgahagan/shelf（AGPL-3.0）的“多来源级联 + 封面管线”思路：
 * 中文 ISBN 优先 NeoDB，其次 Google Books / Open Library；英文 ISBN 顺序相反。
 * 所有来源并行请求、独立超时，单个来源失败不影响其他来源。
 */

const { normalizeISBN, formatISBN } = require('./isbn.cjs');

const UA = 'FamilyShelf/1.0 (+https://github.com/xudewu/family-library; local-first home library)';
const PROVIDER_LABELS = { douban: '豆瓣读书', neodb: 'NeoDB', google: 'Google Books', openlibrary: 'Open Library' };
const PROVIDER_IDS = ['douban', 'neodb', 'openlibrary', 'google'];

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
      openlibrary_author_keys: authors.map((a) => a && a.key).filter((k) => /^\/authors\/OL\d+A$/.test(String(k || ''))).slice(0, 3),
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

/* ---------------------- 豆瓣读书（中国大陆网络可直连） ---------------------- */

const DOUBAN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const DOUBAN_HEADERS = {
  'User-Agent': DOUBAN_UA,
  Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9',
  Referer: 'https://book.douban.com/',
};

function decodeHtmlEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch { return ''; } })
    .replace(/&amp;/gi, '&');
}

function stripHtml(s) {
  return decodeHtmlEntities(String(s == null ? '' : s)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function upgradeDoubanCover(url) {
  if (!url) return '';
  return String(url).replace(/\/view\/subject\/s\/public\//, '/view/subject/l/public/');
}

async function fetchDoubanText(fetchImpl, url, { timeoutMs = 8000 } = {}) {
  let res;
  try {
    res = await fetchImpl(url, { headers: DOUBAN_HEADERS, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const timeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new ProviderError(timeout ? '请求超时' : '网络不可达', timeout ? 'timeout' : 'network');
  }
  if (res.status === 404) throw new ProviderError('未收录', 'notfound', 404);
  if (res.status === 403 || res.status === 418) throw new ProviderError('访问受限，请稍后再试', 'quota', res.status);
  if (res.status === 429) throw new ProviderError('请求过于频繁（配额用尽）', 'quota', 429);
  if (!res.ok) throw new ProviderError(`服务返回 ${res.status}`, 'http', res.status);
  try {
    return { text: await res.text(), url: res.url || url };
  } catch {
    throw new ProviderError('返回内容无法解析', 'parse');
  }
}

/** 解析豆瓣图书详情页 #info 区块的「标签: 值」列表。 */
function parseDoubanInfo(html) {
  const idx = html.indexOf('id="info"');
  if (idx < 0) return {};
  let end = html.indexOf('</div>', idx);
  if (end < 0) end = Math.min(html.length, idx + 5000);
  const block = html.slice(idx, end);
  const chunks = block.split(/<span class="pl">/i).slice(1);
  const info = {};
  for (const chunk of chunks) {
    const close = chunk.indexOf('</span>');
    if (close < 0) continue;
    const label = stripHtml(chunk.slice(0, close)).replace(/[:：]\s*$/, '').trim();
    let rest = chunk.slice(close + '</span>'.length);
    const next = rest.indexOf('<span class="pl">');
    if (next >= 0) rest = rest.slice(0, next);
    rest = rest.replace(/^[\s:：]+/, '');
    const links = [...rest.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => stripHtml(m[1])).filter(Boolean);
    const value = links.length ? links.join(' / ') : stripHtml(rest).replace(/\s+/g, ' ').trim();
    if (label && value) info[label] = value;
  }
  return info;
}

function parseDoubanBook(html, { sourceUrl = '', isbn = '' } = {}) {
  if (!html || typeof html !== 'string') return null;
  const titleM = html.match(/<span[^>]*property="v:itemreviewed"[^>]*>([\s\S]*?)<\/span>/i)
    || html.match(/property="og:title"\s+content="([^"]*)"/i);
  const title = cleanText(stripHtml(titleM ? titleM[1] : ''));
  if (!title) return null;
  const info = parseDoubanInfo(html);
  const ogImage = (html.match(/property="og:image"\s+content="([^"]+)"/i) || [])[1] || '';
  const mainPic = (html.match(/id="mainpic"[\s\S]{0,600}?<img[^>]+src="([^"]+)"/i) || [])[1] || '';
  const cover = cleanText(decodeHtmlEntities(ogImage || mainPic || ''));
  const ratingM = html.match(/property="v:average"[^>]*>\s*([\d.]+)/i);
  const votesM = html.match(/property="v:votes"[^>]*>\s*(\d+)/i);
  const canonical = (html.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/i) || [])[1]
    || (html.match(/<link[^>]+href="([^"]+)"[^>]+rel="canonical"/i) || [])[1] || '';
  const subjectId = (html.match(/book\.douban\.com\/subject\/(\d+)/) || [])[1] || '';
  const pageNorm = normalizeISBN(info.ISBN || info.isbn || isbn || '');
  const priceRaw = info['定价'] || '';
  const priceM = priceRaw.match(/^([\d.]+)\s*元$/);
  const price = priceM ? `CNY ${Number(priceM[1]).toFixed(2)}` : cleanText(priceRaw);
  const descM = (() => {
    const li = html.indexOf('id="link-report"');
    const scope = li >= 0 ? html.slice(li, li + 9000) : html;
    return scope.match(/class="intro"[^>]*>([\s\S]*?)<\/div>/i);
  })();
  const description = descM ? cleanText(stripHtml(descM[1])) : '';
  const finalIsbn = pageNorm.valid ? pageNorm.isbn13 : '';
  return {
    isbn: finalIsbn,
    title,
    subtitle: cleanText(info['副标题'] || ''),
    orig_title: cleanText(info['原作名'] || ''),
    authors: cleanText(info['作者'] || ''),
    translators: cleanText(info['译者'] || ''),
    publisher: cleanText(info['出版社'] || ''),
    publish_place: '',
    published_date: cleanText(info['出版时间'] || info['出版年'] || ''),
    pages: toInt(info['页数']),
    price,
    binding: cleanText(info['装帧'] || ''),
    series: cleanText(info['丛书'] || ''),
    language: finalIsbn && isChineseISBN(finalIsbn) ? '中文' : '',
    category: '',
    description,
    cover_url: cover,
    external_rating: ratingM ? Number(ratingM[1]) : null,
    external_rating_count: votesM ? toInt(votesM[1]) : null,
    source: 'douban',
    source_url: cleanText(canonical) || (subjectId ? `https://book.douban.com/subject/${subjectId}/` : cleanText(sourceUrl)),
    extra: { douban_id: subjectId || '', tags: [] },
  };
}

// 豆瓣请求的短时内存缓存（10 分钟），避免重复搜索触发反爬并加快响应；按 fetchImpl 隔离
const DOUBAN_CACHE_TTL = 10 * 60 * 1000;
const doubanCacheByFetch = new WeakMap();

function doubanCacheFor(fetchImpl) {
  if (!fetchImpl || (typeof fetchImpl !== 'function' && typeof fetchImpl !== 'object')) return new Map();
  let m = doubanCacheByFetch.get(fetchImpl);
  if (!m) { m = new Map(); doubanCacheByFetch.set(fetchImpl, m); }
  return m;
}

async function cachedDouban(fetchImpl, key, fn) {
  const m = doubanCacheFor(fetchImpl);
  const hit = m.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const value = await fn();
  if (m.size > 200) m.clear();
  m.set(key, { value, expires: Date.now() + DOUBAN_CACHE_TTL });
  return value;
}

async function doubanBySubjectId(fetchImpl, id, opts = {}) {
  return cachedDouban(fetchImpl, `subject:${id}`, async () => {
    const url = `https://book.douban.com/subject/${encodeURIComponent(id)}/`;
    const res = await fetchDoubanText(fetchImpl, url, opts);
    return parseDoubanBook(res.text, { sourceUrl: res.url });
  });
}

async function doubanByISBN(fetchImpl, isbn, opts = {}) {
  return cachedDouban(fetchImpl, `isbn:${isbn}`, async () => {
    const url = `https://book.douban.com/isbn/${encodeURIComponent(isbn)}/`;
    const res = await fetchDoubanText(fetchImpl, url, opts);
    const book = parseDoubanBook(res.text, { sourceUrl: res.url, isbn });
    if (!book) throw new ProviderError('未收录', 'notfound', 404);
    if (book.isbn && book.isbn !== isbn) throw new ProviderError('未收录', 'notfound', 404);
    book.isbn = isbn;
    return book;
  });
}

async function doubanSearch(fetchImpl, query, opts = {}) {
  return cachedDouban(fetchImpl, `search:${query}`, () => doubanSearchRaw(fetchImpl, query, opts));
}

async function doubanSearchRaw(fetchImpl, query, opts = {}) {
  const norm = normalizeISBN(query);
  if (norm.valid) {
    try {
      const book = await doubanByISBN(fetchImpl, norm.isbn13, opts);
      return book ? [book] : [];
    } catch (err) {
      if (err instanceof ProviderError && err.kind === 'notfound') return [];
      throw err;
    }
  }
  const url = `https://book.douban.com/j/subject_suggest?q=${encodeURIComponent(query)}`;
  const data = await fetchJson(fetchImpl, url, { ...opts, headers: { ...DOUBAN_HEADERS, Accept: 'application/json, text/plain, */*' } });
  const list = Array.isArray(data) ? data.filter((x) => x && x.type === 'b' && x.id && x.title) : [];
  const items = list.slice(0, 10).map((x) => ({
    isbn: '',
    title: cleanText(x.title),
    subtitle: '',
    orig_title: '',
    authors: cleanText(x.author_name || ''),
    translators: '',
    publisher: '',
    publish_place: '',
    published_date: cleanText(x.year || ''),
    pages: null,
    price: '',
    binding: '',
    series: '',
    language: '',
    category: '',
    description: '',
    cover_url: upgradeDoubanCover(cleanText(x.pic || '')),
    external_rating: null,
    external_rating_count: null,
    source: 'douban',
    source_url: cleanText(x.url || `https://book.douban.com/subject/${x.id}/`),
    extra: { douban_id: String(x.id), tags: [] },
  }));
  // 并行补全前 5 条详情（拿到 ISBN、出版社、页数、定价、简介等），单条失败保留联想基础信息
  const detailOpts = { timeoutMs: Math.min(Number(opts.timeoutMs) || 8000, 4500) };
  await Promise.all(items.slice(0, 5).map(async (item) => {
    try {
      const detail = await doubanBySubjectId(fetchImpl, item.extra.douban_id, detailOpts);
      if (!detail) return;
      for (const k of ['isbn', 'subtitle', 'orig_title', 'authors', 'translators', 'publisher', 'published_date', 'pages', 'price', 'binding', 'series', 'description', 'cover_url', 'external_rating', 'external_rating_count', 'language']) {
        if (detail[k] !== '' && detail[k] !== null && detail[k] !== undefined) item[k] = detail[k];
      }
      if (detail.extra && detail.extra.douban_id) item.extra.douban_id = detail.extra.douban_id;
    } catch { /* 保留联想基础信息 */ }
  }));
  return items;
}

/* --------------------------- 来源健康与快速返回 --------------------------- */

const PROVIDER_DOWN_MS = 2 * 60 * 1000;
const healthByFetch = new WeakMap();

function healthFor(fetchImpl) {
  if (!fetchImpl || (typeof fetchImpl !== 'function' && typeof fetchImpl !== 'object')) return new Map();
  let m = healthByFetch.get(fetchImpl);
  if (!m) { m = new Map(); healthByFetch.set(fetchImpl, m); }
  return m;
}

function isProviderDown(fetchImpl, id) {
  const h = healthFor(fetchImpl).get(id);
  return Boolean(h && h.until > Date.now());
}

function noteProviderStatus(fetchImpl, id, status) {
  const m = healthFor(fetchImpl);
  if (status === 'timeout' || status === 'network') m.set(id, { until: Date.now() + PROVIDER_DOWN_MS });
  else m.delete(id);
}

/** 不可达来源在冷却期内直接跳过；正常来源记录健康状态。 */
function launchProvider(fetchImpl, id, fn) {
  if (isProviderDown(fetchImpl, id)) {
    return Promise.resolve({ id, status: 'skipped', message: '近期不可达，已跳过', value: null });
  }
  return runProvider(id, fn).then((r) => {
    noteProviderStatus(fetchImpl, id, r.status);
    return r;
  });
}

/**
 * 并行查询所有来源：一旦主来源给出结果（或任一来源成功），最多再等 graceMs 收集其他来源，
 * 然后立即返回；未返回的来源标记为 skipped，避免国内网络等待境外来源超时 7.5 秒。
 */
function settleProviders(tasks, { primaryId = null, graceMs = 700 } = {}) {
  const ids = Object.keys(tasks);
  return new Promise((resolve) => {
    const results = new Map();
    let remaining = ids.length;
    let done = false;
    let timer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      const settled = [];
      const pending = [];
      for (const id of ids) {
        const r = results.get(id);
        if (r) settled.push(r);
        else pending.push({ id, status: 'skipped', message: '未等待', value: null });
      }
      resolve({ settled, pending });
    };
    const armGrace = () => {
      if (!timer) timer = setTimeout(finish, graceMs);
      if (timer && typeof timer.unref === 'function') timer.unref();
    };
    for (const id of ids) {
      Promise.resolve(tasks[id]).then((r) => {
        if (done) return;
        results.set(id, r);
        remaining -= 1;
        if (remaining <= 0) { finish(); return; }
        const success = r.status === 'ok' && (Array.isArray(r.value) ? r.value.length > 0 : Boolean(r.value));
        const isPrimary = primaryId && id === primaryId && r.status !== 'skipped';
        if (success || isPrimary) armGrace();
      }).catch(() => {
        if (done) return;
        remaining -= 1;
        if (remaining <= 0) finish();
      });
    }
  });
}

function collectProviderStatuses(settled, pending) {
  const all = [...settled, ...pending];
  return PROVIDER_IDS.map((id) => {
    const r = all.find((x) => x.id === id) || { id, status: 'skipped', message: '未等待', value: null };
    const { value, ...rest } = r;
    return rest;
  });
}

/* ------------------------------ 合并逻辑 ------------------------------ */

const SCALAR_FIELDS = [
  'title', 'subtitle', 'orig_title', 'authors', 'author_country', 'author_era', 'author_birth', 'author_death',
  'translators', 'publisher', 'publish_place', 'published_date',
  'pages', 'price', 'binding', 'series', 'series_no', 'language', 'category', 'genre', 'description', 'cover_url',
  'external_rating', 'external_rating_count', 'source_url',
];

/** 根据分类、标签、标题与简介推断风格/体裁（可编辑建议，词表来自 taxonomy.GENRES）。 */
function inferGenre(book) {
  if (!book) return '';
  const text = [book.category, book.genre, ...(Array.isArray(book.tags) ? book.tags : []), book.title, book.subtitle, String(book.description || '').slice(0, 600)]
    .join(' ').toLowerCase();
  const rules = [
    ['绘本', /绘本|图画书|picture book|board book/i],
    ['漫画图像小说', /漫画|图像小说|comic|graphic novel|manga/i],
    ['童话', /童话|fairy tale/i],
    ['寓言', /寓言|fable/i],
    ['魔幻现实主义', /魔幻现实主义|magical realism/i],
    ['写实主义', /写实主义|realism/i],
    ['浪漫主义', /浪漫主义|romanticism/i],
    ['现代主义', /现代主义|modernism/i],
    ['古典主义', /古典主义|classicism/i],
    ['杂文', /杂文/i],
    ['随笔', /随笔|散文|essay/i],
    ['日记书信', /日记|书信|diary|letters/i],
    ['纪实非虚构', /纪实|非虚构|报告文学|传记|回忆录|non-?fiction|biography|memoir/i],
    ['史诗', /史诗|epic/i],
    ['科普说明', /科普|说明文|popular science/i],
    ['工具书', /词典|字典|工具书|dictionary|encyclopedia/i],
    ['教材', /教材|教辅|课本|textbook/i],
    ['画册', /画册|摄影集|图鉴|album|photography/i],
  ];
  for (const [name, re] of rules) if (re.test(text)) return name;
  return '';
}

/**
 * 常见作者的国籍与时代提示库。仅作为自动补全的「可编辑建议」，
 * 网络来源（Open Library 作者档案）优先，查不到时用它兜底，用户始终可手动修改。
 * 格式：[作者名, 国家/地区, 时代, 生年, 卒年]
 */
const AUTHOR_HINTS = [
  ['余华', '中国', '当代', '1960', ''], ['莫言', '中国', '当代', '1955', ''], ['刘慈欣', '中国', '当代', '1963', ''],
  ['鲁迅', '中国', '近现代', '1881', '1936'], ['老舍', '中国', '近现代', '1899', '1966'], ['巴金', '中国', '近现代', '1904', '2005'],
  ['钱钟书', '中国', '近现代', '1910', '1998'], ['杨绛', '中国', '近现代', '1911', '2016'], ['沈从文', '中国', '近现代', '1902', '1988'],
  ['张爱玲', '中国', '近现代', '1920', '1995'], ['贾平凹', '中国', '当代', '1952', ''], ['路遥', '中国', '当代', '1949', '1992'],
  ['陈忠实', '中国', '当代', '1942', '2016'], ['王小波', '中国', '当代', '1952', '1997'], ['汪曾祺', '中国', '近现代', '1920', '1997'],
  ['史铁生', '中国', '当代', '1951', '2010'], ['迟子建', '中国', '当代', '1964', ''], ['毕飞宇', '中国', '当代', '1964', ''],
  ['苏童', '中国', '当代', '1963', ''], ['王安忆', '中国', '当代', '1954', ''], ['韩少功', '中国', '当代', '1953', ''],
  ['李娟', '中国', '当代', '1979', ''], ['三毛', '中国', '近现代', '1943', '1991'], ['金庸', '中国', '近现代', '1924', '2018'],
  ['古龙', '中国', '近现代', '1938', '1985'], ['梁羽生', '中国', '近现代', '1924', '2009'], ['曹雪芹', '中国', '清代', '约1715', '约1763'],
  ['罗贯中', '中国', '元末明初', '约1330', '约1400'], ['施耐庵', '中国', '元末明初', '约1296', '约1370'], ['吴承恩', '中国', '明代', '约1500', '约1582'],
  ['司马迁', '中国', '西汉', '约前145', '约前86'], ['陶渊明', '中国', '东晋', '约365', '427'], ['李白', '中国', '唐代', '701', '762'],
  ['杜甫', '中国', '唐代', '712', '770'], ['苏轼', '中国', '北宋', '1037', '1101'], ['王维', '中国', '唐代', '约701', '761'],
  ['屈原', '中国', '战国', '约前340', '约前278'], ['庄子', '中国', '战国', '约前369', '约前286'], ['孔子', '中国', '春秋', '前551', '前479'],
  ['老子', '中国', '春秋', '约前571', '约前471'], ['孙武', '中国', '春秋', '约前545', '约前470'], ['易中天', '中国', '当代', '1947', ''],
  ['当年明月', '中国', '当代', '1979', ''], ['南派三叔', '中国', '当代', '1982', ''], ['郝景芳', '中国', '当代', '1984', ''],
  ['韩寒', '中国', '当代', '1982', ''], ['郭敬明', '中国', '当代', '1983', ''], ['郑渊洁', '中国', '当代', '1955', ''],
  ['杨红樱', '中国', '当代', '1962', ''], ['沈石溪', '中国', '当代', '1952', ''], ['秦文君', '中国', '当代', '1954', ''],
  ['村上春树', '日本', '当代', '1949', ''], ['东野圭吾', '日本', '当代', '1958', ''], ['芥川龙之介', '日本', '近现代', '1892', '1927'],
  ['太宰治', '日本', '近现代', '1909', '1948'], ['夏目漱石', '日本', '近现代', '1867', '1916'], ['川端康成', '日本', '近现代', '1899', '1972'],
  ['三岛由纪夫', '日本', '近现代', '1925', '1970'], ['松本清张', '日本', '近现代', '1909', '1992'], ['宫崎骏', '日本', '当代', '1941', ''],
  ['青山刚昌', '日本', '当代', '1963', ''], ['尾田荣一郎', '日本', '当代', '1975', ''], ['手冢治虫', '日本', '近现代', '1928', '1989'],
  ['乔治·奥威尔', '英国', '20世纪', '1903', '1950'], ['奥威尔', '英国', '20世纪', '1903', '1950'],
  ['J.K.罗琳', '英国', '当代', '1965', ''], ['J. K. Rowling', '英国', '当代', '1965', ''],
  ['J.R.R.托尔金', '英国', '20世纪', '1892', '1973'], ['托尔金', '英国', '20世纪', '1892', '1973'],
  ['阿加莎·克里斯蒂', '英国', '20世纪', '1890', '1976'], ['柯南·道尔', '英国', '19至20世纪', '1859', '1930'],
  ['查尔斯·狄更斯', '英国', '19世纪', '1812', '1870'], ['狄更斯', '英国', '19世纪', '1812', '1870'],
  ['简·奥斯汀', '英国', '18至19世纪', '1775', '1817'], ['莎士比亚', '英国', '文艺复兴', '1564', '1616'],
  ['马克·吐温', '美国', '19至20世纪', '1835', '1910'], ['海明威', '美国', '20世纪', '1899', '1961'],
  ['菲茨杰拉德', '美国', '20世纪', '1896', '1940'], ['欧·亨利', '美国', '19至20世纪', '1862', '1910'],
  ['斯蒂芬·金', '美国', '当代', '1947', ''], ['丹·布朗', '美国', '当代', '1964', ''],
  ['阿西莫夫', '美国', '20世纪', '1920', '1992'], ['雷·布拉德伯里', '美国', '20世纪', '1920', '2012'],
  ['乔治·R.R.马丁', '美国', '当代', '1948', ''], ['尤瓦尔·赫拉利', '以色列', '当代', '1976', ''],
  ['卡尔·萨根', '美国', '20世纪', '1934', '1996'], ['史蒂芬·霍金', '英国', '当代', '1942', '2018'],
  ['列夫·托尔斯泰', '俄国', '19世纪', '1828', '1910'], ['陀思妥耶夫斯基', '俄国', '19世纪', '1821', '1881'],
  ['契诃夫', '俄国', '19世纪', '1860', '1904'], ['普希金', '俄国', '19世纪', '1799', '1837'],
  ['加西亚·马尔克斯', '哥伦比亚', '20世纪', '1927', '2014'], ['马尔克斯', '哥伦比亚', '20世纪', '1927', '2014'],
  ['豪尔赫·博尔赫斯', '阿根廷', '20世纪', '1899', '1986'], ['博尔赫斯', '阿根廷', '20世纪', '1899', '1986'],
  ['维克多·雨果', '法国', '19世纪', '1802', '1885'], ['雨果', '法国', '19世纪', '1802', '1885'],
  ['巴尔扎克', '法国', '19世纪', '1799', '1850'], ['大仲马', '法国', '19世纪', '1802', '1870'],
  ['儒勒·凡尔纳', '法国', '19世纪', '1828', '1905'], ['凡尔纳', '法国', '19世纪', '1828', '1905'],
  ['安托万·德·圣埃克苏佩里', '法国', '20世纪', '1900', '1944'], ['圣埃克苏佩里', '法国', '20世纪', '1900', '1944'],
  ['阿尔贝·加缪', '法国', '20世纪', '1913', '1960'], ['加缪', '法国', '20世纪', '1913', '1960'],
  ['让-保罗·萨特', '法国', '20世纪', '1905', '1980'], ['萨特', '法国', '20世纪', '1905', '1980'],
  ['弗朗茨·卡夫卡', '奥匈帝国', '20世纪', '1883', '1924'], ['卡夫卡', '奥匈帝国', '20世纪', '1883', '1924'],
  ['弗里德里希·尼采', '德国', '19世纪', '1844', '1900'], ['尼采', '德国', '19世纪', '1844', '1900'],
  ['西格蒙德·弗洛伊德', '奥地利', '19至20世纪', '1856', '1939'], ['弗洛伊德', '奥地利', '19至20世纪', '1856', '1939'],
  ['卡尔·荣格', '瑞士', '20世纪', '1875', '1961'], ['荣格', '瑞士', '20世纪', '1875', '1961'],
  ['亚当·斯密', '英国', '18世纪', '1723', '1790'], ['约翰·梅纳德·凯恩斯', '英国', '20世纪', '1883', '1946'],
  ['丹尼尔·卡尼曼', '以色列/美国', '当代', '1934', '2024'], ['彼得·德鲁克', '美国', '20世纪', '1909', '2005'],
  ['稻盛和夫', '日本', '当代', '1932', '2022'], ['安徒生', '丹麦', '19世纪', '1805', '1875'],
  ['格林兄弟', '德国', '18至19世纪', '', ''], ['歌德', '德国', '18至19世纪', '1749', '1832'],
];

function cleanAuthorKey(name) {
  return String(name || '').replace(/[\s·.．,，()（）]/g, '').toLowerCase();
}

function inferAuthorHints(authorsLine) {
  const out = { author_country: '', author_era: '', author_birth: '', author_death: '' };
  if (!authorsLine) return out;
  const names = String(authorsLine).split(/\s*\/\s*/).filter(Boolean);
  const countries = [];
  const eras = [];
  const births = [];
  const deaths = [];
  for (const raw of names) {
    const key = cleanAuthorKey(raw);
    if (!key) continue;
    let hit = null;
    for (const [name, country, era, birth, death] of AUTHOR_HINTS) {
      const nk = cleanAuthorKey(name);
      if (key === nk || (nk.length >= 3 && key.includes(nk))) { hit = { country, era, birth, death }; break; }
    }
    if (!hit) continue;
    if (hit.country && !countries.includes(hit.country)) countries.push(hit.country);
    if (hit.era && !eras.includes(hit.era)) eras.push(hit.era);
    if (hit.birth && !births.includes(hit.birth)) births.push(hit.birth);
    if (hit.death && !deaths.includes(hit.death)) deaths.push(hit.death);
  }
  out.author_country = countries.join(' / ');
  out.author_era = eras.join(' / ');
  out.author_birth = births.join(' / ');
  out.author_death = deaths.join(' / ');
  return out;
}

const OL_COUNTRY_NAMES = {
  US: '美国', GB: '英国', CN: '中国', JP: '日本', FR: '法国', DE: '德国', RU: '俄罗斯',
  CA: '加拿大', AU: '澳大利亚', IN: '印度', IT: '意大利', ES: '西班牙', BR: '巴西',
  DK: '丹麦', SE: '瑞典', NO: '挪威', CH: '瑞士', AT: '奥地利', IL: '以色列', KR: '韩国',
  TW: '中国台湾', HK: '中国香港',
};

function yearFromDate(s) {
  const m = String(s || '').match(/(\d{3,4})/);
  return m ? m[1] : '';
}

function eraFromYears(birth, death) {
  const y = Number(yearFromDate(birth));
  if (!y) return '';
  if (y < 1900) return `${Math.floor(y / 100) + 1}世纪`;
  if (y < 2000) return '20世纪';
  return '当代';
}

/** 依据 Open Library 作者档案补充作者国家/年代；任何失败都静默忽略。 */
async function enrichAuthorFromOpenLibrary(book, fetchImpl, timeoutMs) {
  const keys = (book.extra && book.extra.openlibrary_author_keys) || [];
  if (!Array.isArray(keys) || keys.length === 0) return;
  const tasks = keys.slice(0, 3).map((key) =>
    fetchJson(fetchImpl, `https://openlibrary.org${key}.json`, { timeoutMs: Math.min(timeoutMs, 3500) })
      .then((d) => d && typeof d === 'object' ? d : null)
      .catch(() => null),
  );
  const docs = (await Promise.all(tasks)).filter(Boolean);
  if (!docs.length) return;
  const countries = [];
  const births = [];
  const deaths = [];
  for (const d of docs) {
    const code = String(d.country || '').split('/').pop().trim().toUpperCase();
    const cname = OL_COUNTRY_NAMES[code];
    if (cname && !countries.includes(cname)) countries.push(cname);
    const b = yearFromDate(d.birth_date);
    const de = yearFromDate(d.death_date);
    if (b && !births.includes(b)) births.push(b);
    if (de && !deaths.includes(de)) deaths.push(de);
  }
  if (countries.length && !book.author_country) book.author_country = countries.join(' / ');
  if (births.length && !book.author_birth) book.author_birth = births.join(' / ');
  if (deaths.length && !book.author_death) book.author_death = deaths.join(' / ');
  if (!book.author_era && book.author_birth) book.author_era = eraFromYears(book.author_birth, book.author_death);
}

async function enrichAuthorFields(book, { fetchImpl = fetch, timeoutMs = 7500 } = {}) {
  if (!book) return book;
  const hints = inferAuthorHints(book.authors);
  for (const k of Object.keys(hints)) {
    if (!book[k] && hints[k]) book[k] = hints[k];
  }
  if (!book.author_country || !book.author_birth || !book.author_era) {
    try { await enrichAuthorFromOpenLibrary(book, fetchImpl, timeoutMs); } catch { /* ignore */ }
  }
  // 有生年但没有时代标签时自动推断
  if (!book.author_era && book.author_birth) book.author_era = eraFromYears(book.author_birth, book.author_death);
  return book;
}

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
  // 高优先级来源的 extra 字段优先，低优先级只补缺
  for (const r of [...ordered].reverse()) Object.assign(merged.extra, r.extra || {});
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

async function lookupByISBN(rawIsbn, { fetchImpl = fetch, timeoutMs = 7500, graceMs = 700 } = {}) {
  const norm = normalizeISBN(rawIsbn);
  if (!norm.valid) {
    const err = new Error(norm.reason || 'ISBN 无效');
    err.code = 'INVALID_ISBN';
    err.status = 400;
    throw err;
  }
  const isbn = norm.isbn13;
  const opts = { timeoutMs };
  const cjk = isChineseISBN(isbn);
  const order = cjk ? ['neodb', 'douban', 'google', 'openlibrary'] : ['google', 'openlibrary', 'neodb', 'douban'];
  const tasks = {
    douban: launchProvider(fetchImpl, 'douban', () => doubanByISBN(fetchImpl, isbn, opts)),
    neodb: launchProvider(fetchImpl, 'neodb', () => neodbByISBN(fetchImpl, isbn, opts)),
    openlibrary: launchProvider(fetchImpl, 'openlibrary', () => openLibraryByISBN(fetchImpl, isbn, opts)),
    google: launchProvider(fetchImpl, 'google', () => googleByISBN(fetchImpl, isbn, opts)),
  };
  const { settled, pending } = await settleProviders(tasks, { primaryId: cjk ? 'douban' : 'google', graceMs });
  const providers = collectProviderStatuses(settled, pending);
  const book = mergeResults(settled.filter((s) => s.status === 'ok').map((s) => s.value), order);
  if (book) {
    book.isbn = isbn;
    if (!book.genre) book.genre = inferGenre(book);
    await enrichAuthorFields(book, { fetchImpl, timeoutMs });
  }
  return { found: Boolean(book), isbn, isbn10: norm.isbn10, book, providers };
}

function dedupeKey(item) {
  if (item.isbn) return `i:${item.isbn}`;
  return `t:${String(item.title).toLowerCase().replace(/\s+/g, '')}|${String(item.authors).toLowerCase().slice(0, 12)}`;
}

async function searchBooks(query, { fetchImpl = fetch, timeoutMs = 7500, limit = 14, graceMs = 700 } = {}) {
  const q = cleanText(query);
  if (!q) return { results: [], providers: [] };
  const opts = { timeoutMs };
  const cjk = /[\u3400-\u9fff]/.test(q);
  const tasks = {
    douban: launchProvider(fetchImpl, 'douban', () => doubanSearch(fetchImpl, q, opts)),
    neodb: launchProvider(fetchImpl, 'neodb', () => neodbSearch(fetchImpl, q, opts)),
    openlibrary: launchProvider(fetchImpl, 'openlibrary', () => openLibrarySearch(fetchImpl, q, opts)),
    google: launchProvider(fetchImpl, 'google', () => googleSearch(fetchImpl, q, opts)),
  };
  const { settled, pending } = await settleProviders(tasks, { primaryId: cjk ? 'douban' : 'neodb', graceMs });
  const providers = collectProviderStatuses(settled, pending);
  const order = cjk ? ['douban', 'neodb', 'google', 'openlibrary'] : ['neodb', 'google', 'openlibrary', 'douban'];
  const byId = new Map(settled.map((s) => [s.id, s.value]));
  const seen = new Set();
  const results = [];
  for (const src of order) {
    const list = byId.get(src);
    for (const item of Array.isArray(list) ? list : []) {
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
  const isDoubanImage = /(^|\.)doubanio\.com$/i.test(u.hostname) || /(^|\.)douban\.com$/i.test(u.hostname);
  const headersList = [
    { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
    {
      'User-Agent': DOUBAN_UA,
      Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
      Referer: isDoubanImage ? 'https://book.douban.com/' : `${u.protocol}//${u.host}/`,
    },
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
  mapDouban: parseDoubanBook,
  doubanByISBN,
  doubanSearch,
  mergeResults,
  isChineseISBN,
  cleanTags,
  guessCategory,
  mapLanguage,
  formatISBN,
  inferAuthorHints,
  inferGenre,
};
