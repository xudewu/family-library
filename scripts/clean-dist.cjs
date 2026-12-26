'use strict';
const fs = require('fs');
const path = require('path');

// 不直接递归删除目录（避免宿主环境的回收站安全删除钩子在大文件数时超时），
// 而是把旧 dist 移动到 node_modules/.cache 下；新构建从零写入全新的 dist。
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
if (fs.existsSync(dist)) {
  const cacheDir = path.join(root, 'node_modules', '.cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const target = path.join(cacheDir, `old-dist-${Date.now()}`);
  fs.renameSync(dist, target);
  console.log('[clean-dist] moved old dist to cache:', target);
}
fs.mkdirSync(dist, { recursive: true });
