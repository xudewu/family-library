'use strict';

/**
 * 多维分类体系 + 自定义分类 + 自定义字段。
 * - 系统自带分类树 / 风格 / 适龄分档作为推荐词表，category/genre 仍为自由文本，兼容历史数据。
 * - 自定义分类（custom_categories）为多对多标签，一本书可归入多个自定义分类。
 * - 自定义字段（custom_fields）由用户定义名称、类型与选项，值保存在 book_field_values。
 */

const { nowISO, parseJSON } = require('./db.cjs');

/** 系统自带分类树：顶层大类 -> 细分类（可作推荐与分组统计） */
const CATEGORY_TREE = {
  文学: ['中国当代小说', '中国古典文学', '外国文学', '经典名著', '科幻', '推理悬疑', '奇幻冒险', '诗歌', '散文随笔', '戏剧', '童话寓言', '报告文学'],
  '童书与绘本': ['绘本', '桥梁书', '儿童文学', '少儿科普', '亲子共读', '启蒙认知', '英文分级读物'],
  '历史与人文': ['历史', '人物传记', '回忆录', '哲学', '宗教', '考古', '地理与旅行'],
  '社科与思想': ['社会学', '心理学', '政治与法律', '经济与管理', '人类学', '教育学'],
  '科学与技术': ['科普', '数学', '物理与天文', '生命科学', '计算机与编程', '人工智能', '工程与医学', '农学'],
  '艺术与生活': ['艺术', '设计', '音乐', '建筑', '摄影', '影视', '烹饪美食', '园艺手工', '健康养生'],
  '工具与参考': ['词典工具书', '教材教辅', '语言学习', '地图年鉴'],
  其他: ['其他'],
};

/** 风格 / 体裁推荐词表 */
const GENRES = [
  '写实主义', '浪漫主义', '魔幻现实主义', '现代主义', '古典主义', '寓言', '童话',
  '随笔', '杂文', '日记书信', '纪实非虚构', '史诗', '漫画图像小说', '科普说明',
  '工具书', '教材', '画册', '绘本', '其他',
];

/** 适读年龄分档（用于快速筛选，age_min/age_max 仍为精确数值） */
const AGE_BANDS = [
  { key: '0-3', label: '0–3 岁 · 婴幼儿', min: 0, max: 3 },
  { key: '3-6', label: '3–6 岁 · 学龄前', min: 3, max: 6 },
  { key: '6-9', label: '6–9 岁 · 小学低年级', min: 6, max: 9 },
  { key: '9-12', label: '9–12 岁 · 小学高年级', min: 9, max: 12 },
  { key: '12-15', label: '12–15 岁 · 少年', min: 12, max: 15 },
  { key: '15-18', label: '15–18 岁 · 青少年', min: 15, max: 18 },
  { key: '18+', label: '18 岁以上 · 成人', min: 18, max: 120 },
  { key: 'all', label: '全年龄', min: 0, max: 120 },
];

const FIELD_TYPES = ['text', 'number', 'date', 'select'];

function taxonomyVocab() {
  return {
    categoryTree: CATEGORY_TREE,
    categories: Object.values(CATEGORY_TREE).flat(),
    genres: GENRES,
    ageBands: AGE_BANDS,
    fieldTypes: FIELD_TYPES,
  };
}

function listCustomCategories(db) {
  return db.prepare('SELECT * FROM custom_categories ORDER BY sort_order, id').all();
}

function listCustomFields(db) {
  return db.prepare('SELECT * FROM custom_fields ORDER BY sort_order, id').all().map((f) => ({
    ...f,
    options: parseJSON(f.options, []),
  }));
}

/** 读取每本书的自定义分类 id 与自定义字段值，供 DTO 挂载；可传 bookIds 限定范围。 */
function readBookTaxonomies(db, bookIds = null) {
  const cats = new Map();
  const vals = new Map();
  if (bookIds) {
    if (!bookIds.length) return { cats, vals };
    const ph = bookIds.map(() => '?').join(',');
    for (const r of db.prepare(`SELECT book_id, category_id FROM book_categories WHERE book_id IN (${ph})`).all(...bookIds)) {
      if (!cats.has(r.book_id)) cats.set(r.book_id, []);
      cats.get(r.book_id).push(r.category_id);
    }
    for (const r of db.prepare(`SELECT book_id, field_id, value FROM book_field_values WHERE book_id IN (${ph})`).all(...bookIds)) {
      if (!vals.has(r.book_id)) vals.set(r.book_id, {});
      vals.get(r.book_id)[r.field_id] = r.value;
    }
    return { cats, vals };
  }
  for (const r of db.prepare('SELECT book_id, category_id FROM book_categories').all()) {
    if (!cats.has(r.book_id)) cats.set(r.book_id, []);
    cats.get(r.book_id).push(r.category_id);
  }
  for (const r of db.prepare('SELECT book_id, field_id, value FROM book_field_values').all()) {
    if (!vals.has(r.book_id)) vals.set(r.book_id, {});
    vals.get(r.book_id)[r.field_id] = r.value;
  }
  return { cats, vals };
}

function attachBookTaxonomies(db, dto) {
  const catDefs = listCustomCategories(db);
  const fieldDefs = listCustomFields(db);
  const catMap = new Map(catDefs.map((c) => [c.id, c]));
  const fieldMap = new Map(fieldDefs.map((f) => [f.id, f]));
  const catIds = db.prepare('SELECT category_id FROM book_categories WHERE book_id = ?').all(dto.id).map((r) => r.category_id);
  const valueRows = db.prepare('SELECT field_id, value FROM book_field_values WHERE book_id = ?').all(dto.id);
  const customValues = {};
  for (const r of valueRows) {
    const f = fieldMap.get(r.field_id);
    if (f) customValues[f.name] = r.value;
  }
  return {
    ...dto,
    custom_categories: catIds.map((id) => catMap.get(id)).filter(Boolean),
    custom_category_ids: catIds,
    custom_fields: customValues,
  };
}

function validateCategoryBody(body, existing = null) {
  const name = String(body?.name ?? existing?.name ?? '').trim().slice(0, 40);
  if (!name) { const e = new Error('分类名称不能为空'); e.status = 400; throw e; }
  const color = String(body?.color ?? existing?.color ?? '#B4532A').trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) { const e = new Error('颜色格式应为 #RRGGBB'); e.status = 400; throw e; }
  const description = String(body?.description ?? existing?.description ?? '').trim().slice(0, 200);
  const sortOrder = body?.sort_order != null ? Math.round(Number(body.sort_order) || 0) : (existing?.sort_order ?? 0);
  return { name, color, description, sort_order: sortOrder };
}

function validateFieldBody(body, existing = null) {
  const name = String(body?.name ?? existing?.name ?? '').trim().slice(0, 40);
  if (!name || !/^[A-Za-z0-9_一-鿿]+$/.test(name)) {
    const e = new Error('字段标识只能包含中英文、数字与下划线，且不能为空');
    e.status = 400;
    throw e;
  }
  const label = String(body?.label ?? existing?.label ?? name).trim().slice(0, 60);
  if (!label) { const e = new Error('字段显示名称不能为空'); e.status = 400; throw e; }
  const type = String(body?.type ?? existing?.type ?? 'text').trim();
  if (!FIELD_TYPES.includes(type)) { const e = new Error('字段类型不支持'); e.status = 400; throw e; }
  let options = [];
  if (type === 'select') {
    const raw = body?.options !== undefined ? body.options : parseJSON(existing?.options, []);
    options = (Array.isArray(raw) ? raw : String(raw || '').split(/[,，、;；\n]/))
      .map((x) => String(x || '').trim().slice(0, 40)).filter(Boolean).slice(0, 40);
    if (options.length === 0) { const e = new Error('下拉字段至少需要 1 个选项'); e.status = 400; throw e; }
  }
  const sortOrder = body?.sort_order != null ? Math.round(Number(body.sort_order) || 0) : (existing?.sort_order ?? 0);
  return { name, label, type, options: JSON.stringify(options), sort_order: sortOrder };
}

/** 应用某本书的自定义分类与自定义字段值（在 insertBook / updateBook 之后调用）。 */
function applyBookTaxonomies(db, bookId, body) {
  if (Array.isArray(body?.custom_category_ids)) {
    const ids = [...new Set(body.custom_category_ids.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))];
    db.prepare('DELETE FROM book_categories WHERE book_id = ?').run(bookId);
    const ins = db.prepare('INSERT OR IGNORE INTO book_categories(book_id, category_id) VALUES(?,?)');
    const valid = new Set(listCustomCategories(db).map((c) => c.id));
    for (const id of ids) if (valid.has(id)) ins.run(bookId, id);
  }
  if (body?.custom_fields && typeof body.custom_fields === 'object' && !Array.isArray(body.custom_fields)) {
    const defs = listCustomFields(db);
    const byName = new Map(defs.map((f) => [f.name, f]));
    const upsert = db.prepare('INSERT INTO book_field_values(book_id, field_id, value) VALUES(?,?,?) ON CONFLICT(book_id,field_id) DO UPDATE SET value = excluded.value');
    const del = db.prepare('DELETE FROM book_field_values WHERE book_id = ? AND field_id = ?');
    for (const [name, rawVal] of Object.entries(body.custom_fields)) {
      const def = byName.get(name);
      if (!def) continue;
      const val = String(rawVal ?? '').trim().slice(0, 2000);
      if (val) upsert.run(bookId, def.id, val);
      else del.run(bookId, def.id);
    }
  }
}

module.exports = {
  CATEGORY_TREE, GENRES, AGE_BANDS, FIELD_TYPES,
  taxonomyVocab,
  listCustomCategories, listCustomFields, readBookTaxonomies, attachBookTaxonomies,
  validateCategoryBody, validateFieldBody, applyBookTaxonomies,
};
