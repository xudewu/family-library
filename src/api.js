export async function api(path, { method = 'GET', body, signal } = {}) {
  const opts = { method, headers: {}, signal };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${path}`, opts);
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    const e = new Error('无法连接到本地服务，请重新启动应用');
    e.code = 'NETWORK';
    throw e;
  }
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `请求失败（${res.status}）` };
  }
  if (!res.ok) {
    const err = new Error(data.error || `请求失败（${res.status}）`);
    err.status = res.status;
    err.code = data.code;
    err.data = data;
    throw err;
  }
  return data;
}

/** 通过 Electron 原生对话框导出 PDF；纵向导出时切换打印样式类，避免被横向网格挤压。 */
export async function exportPdfFile(opts = {}) {
  if (!window.familyShelf?.exportPdf) {
    window.print();
    return { ok: false, fallback: true };
  }
  const portrait = opts.landscape === false;
  if (portrait) document.body.classList.add('pdf-portrait');
  try {
    return await window.familyShelf.exportPdf(opts);
  } finally {
    if (portrait) document.body.classList.remove('pdf-portrait');
  }
}

export function qs(params = {}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, v);
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export async function fileToDataUrl(file, maxMB = 6) {
  if (!file) throw new Error('请选择图片');
  if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) throw new Error('请选择 JPG、PNG、WebP 或 GIF 图片');
  if (file.size > maxMB * 1024 * 1024) throw new Error(`图片不能超过 ${maxMB}MB`);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}
