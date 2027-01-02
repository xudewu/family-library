export function pad(n) {
  return String(n).padStart(2, '0');
}

export function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function addDays(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function parseDate(s) {
  const [y, m, d] = String(s || '').split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function fmtDate(s, { withYear = true } = {}) {
  if (!s) return '';
  const d = parseDate(s);
  if (Number.isNaN(d.getTime())) return String(s);
  const md = `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return withYear && String(s).length >= 10 ? `${d.getFullYear()} 年 ${md}` : md;
}

export function fmtShortDate(s) {
  if (!s) return '';
  const d = parseDate(s);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function relativeDate(s) {
  if (!s) return '';
  const today = todayStr();
  if (s === today) return '今天';
  if (s === addDays(today, -1)) return '昨天';
  if (s === addDays(today, -2)) return '前天';
  const diff = Math.round((parseDate(today) - parseDate(s)) / 86400000);
  if (diff > 0 && diff < 7) return `${diff} 天前`;
  if (diff < 0 && diff > -7) return `${-diff} 天后`;
  return fmtDate(s, { withYear: s.slice(0, 4) !== today.slice(0, 4) });
}

export function formatMinutes(mins) {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} 小时 ${r} 分钟` : `${h} 小时`;
}

export function formatHours(mins, digits = 1) {
  const h = (Number(mins) || 0) / 60;
  if (h >= 100) return `${Math.round(h)}`;
  return h.toFixed(digits).replace(/\.0$/, '');
}

export function formatDateRange(from, to) {
  const a = parseDate(from);
  const b = parseDate(to);
  const sameYear = a.getFullYear() === b.getFullYear();
  const sameMonth = sameYear && a.getMonth() === b.getMonth();
  if (sameMonth) return `${a.getFullYear()} 年 ${a.getMonth() + 1} 月 ${a.getDate()} 日 – ${b.getDate()} 日`;
  if (sameYear) return `${a.getFullYear()} 年 ${a.getMonth() + 1} 月 ${a.getDate()} 日 – ${b.getMonth() + 1} 月 ${b.getDate()} 日`;
  return `${a.getFullYear()} 年 ${a.getMonth() + 1} 月 ${a.getDate()} 日 – ${b.getFullYear()} 年 ${b.getMonth() + 1} 月 ${b.getDate()} 日`;
}

export const STATUS_LABEL = { reading: '在读', finished: '已读完', paused: '已暂停', unread: '未读', abandoned: '弃读' };

export const SHELF_STATE_LABEL = { shelf: '在架藏书', wishlist: '想读清单', archived: '已归档' };
export const OWNERSHIP_LABEL = { owned: '自购收藏', gift: '亲友赠送', borrowed: '借入阅读', digital: '电子/有声' };
export const MODE_LABEL = { solo: '自主阅读', together: '亲子共读', audio: '听有声书' };
export const PURCHASE_CHANNELS = ['京东', '当当网', '淘宝/天猫', '拼多多', '多抓鱼', '孔夫子旧书网', '线下书店', '图书馆/借阅', '亲友赠送', '海外网站', '其他'];
export const MILESTONE_CATEGORY_LABEL = { first: '第一次突破', habit: '习惯养成', independent: '独立阅读', writing: '笔记与表达', award: '收获与认可', custom: '特别时刻' };
export const PACE_LABEL = { overdue: '已逾期', behind: '进度落后', upcoming: '尚未开始', on_track: '节奏正常', queue: '排队中', steady: '进行中', done: '已达成', paused: '已暂停', cancelled: '已取消' };
export const FIELD_TYPE_LABEL = { text: '单行文本', number: '数字', date: '日期', select: '下拉选项' };
export const BACKUP_KIND_LABEL = { auto: '自动备份', before: '保护快照', manual: '手动备份' };

export function formatWordCount(w) {
  const n = Number(w) || 0;
  if (n <= 0) return '';
  if (n >= 10000) {
    const v = n / 10000;
    return `${Number(v.toFixed(v >= 100 ? 0 : 1))} 万字`;
  }
  return `${n.toLocaleString()} 字`;
}

export function formatMoney(v, currency = 'CNY') {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return '—';
  const sym = currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : currency === 'HKD' ? 'HK$' : `${currency} `;
  return `${sym}${Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function formatDiscount(d) {
  return d == null ? '' : `${d} 折`;
}

export function weekRange(offset = 0) {
  const now = new Date();
  const end = new Date(now.getTime() + offset * 7 * 86400000);
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - ((end.getDay() + 6) % 7));
  return { start: todayStr(start), end: offset === 0 ? todayStr() : todayStr(end) };
}

export function monthRange(offset = 0) {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { start: todayStr(first), end: offset === 0 ? todayStr() : todayStr(last) };
}

export function greeting() {
  const h = new Date().getHours();
  if (h < 5) return '夜深了';
  if (h < 9) return '早上好';
  if (h < 12) return '上午好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

export function nowTime() {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function currentYear() {
  return new Date().getFullYear();
}

export const READER_COLORS = ['#B4532A', '#2F6B5E', '#C88A2E', '#3E6B8C', '#8A4B6B', '#5C6142', '#7A5C3E', '#4B5B8A'];
export const READER_EMOJIS = ['📖', '🌿', '✨', '🚀', '🌙', '☀️', '🐣', '🦊', '🐼', '🌻', '🎨', '🧭'];

export function sourceLabel(source) {
  const map = {
    douban: '豆瓣读书', neodb: 'NeoDB', openlibrary: 'Open Library', google: 'Google Books', manual: '手动录入', demo: '示例数据', import: 'CSV 导入',
  };
  return map[source] || source || '手动录入';
}
