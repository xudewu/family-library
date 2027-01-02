'use strict';
// 比对改造前后接口基线，忽略动态时间字段；允许白名单内的预期变化（如 /journey 修复）。
const fs = require('node:fs');
const before = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const after = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const DYNAMIC = new Set(['exportedAt', 'today', 'last_auto_backup', 'mtime', 'createdAt', 'created_at', 'generatedAt', 'updated_at', 'mobile_pair_code']);
function norm(v, key) {
  if (DYNAMIC.has(key) || key === 'overdue_days' || key === 'days_idle') return '__DYNAMIC__';
  if (Array.isArray(v)) return v.map((x) => norm(x, ''));
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) {
      if (k === 'readingNowReaders') continue; // 阶段1新增的准确计数字段
      if ((k === 'daily' || k === 'heatmap') && Array.isArray(v[k])) { o[k] = '__ROLLING_WINDOW__'; continue; }
      if (k === 'range' && v[k] && typeof v[k] === 'object') { o[k] = { ...v[k], from: '__D__', to: '__D__', prevFrom: '__D__', prevTo: '__D__' }; continue; }
      o[k] = norm(v[k], k);
    }
    return o;
  }
  return v;
}
let diffs = 0;
for (const ep of Object.keys(before)) {
  const b = before[ep], a = after[ep];
  if (!a) { console.log('MISSING', ep); diffs++; continue; }
  if (b.status !== a.status) {
    if (ep === '/journey' && b.status === 500 && a.status === 200) { console.log('EXPECTED FIX /journey 500 -> 200'); continue; }
    console.log('STATUS DIFF', ep, b.status, '->', a.status); diffs++; continue;
  }
  const nb = JSON.stringify(norm(b.body, '')), na = JSON.stringify(norm(a.body, ''));
  if (nb !== na) {
    console.log('BODY DIFF', ep, 'before', nb.length, 'after', na.length);
    // 打印首个差异位置
    let i = 0; while (i < nb.length && i < na.length && nb[i] === na[i]) i++;
    console.log('   @', i, 'before:', nb.slice(Math.max(0,i-80), i+120));
    console.log('   @', i, 'after :', na.slice(Math.max(0,i-80), i+120));
    diffs++;
  }
}
console.log(diffs === 0 ? 'ALL MATCH (0 diffs)' : `TOTAL DIFFS: ${diffs}`);
process.exitCode = diffs ? 1 : 0;
