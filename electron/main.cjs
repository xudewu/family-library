'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, ipcMain, shell, session, dialog } = require('electron');
const { createApp } = require('../server/app.cjs');
const { lanUrlFor } = require('../server/mobile.cjs');
const U = require('../server/updater.cjs');
const P = require('../server/update-patch.cjs');

const isDev = !app.isPackaged;

let mainWindow = null;
let httpServer = null;
let serverInfo = null;
let db = null;
let createdApp = null;
let updateQuitKind = '';

const updateState = {
  checking: false,
  downloading: false,
  progress: null,
  lastCheck: '',
  lastError: '',
  target: null,
  download: null,
  runner: null,
};

function updateRuntime() {
  const resourcesDir = isDev ? '' : path.dirname(app.getAppPath());
  const appAsarPath = resourcesDir ? path.join(resourcesDir, 'app.asar') : '';
  let depsSignature = '';
  try { depsSignature = P.computeDepsSignature(require('../package.json').dependencies); } catch (_) {}
  return {
    currentVersion: app.getVersion(),
    electronVersion: process.versions.electron,
    depsSignature,
    resourcesDir,
    appAsarPath,
    exePath: process.execPath,
    installProbe: resourcesDir ? P.probeInstallDir({ resourcesDir, appAsarPath }) : { ok: false, reason: 'dev-mode' },
  };
}

function publicUpdateState() {
  return {
    checking: updateState.checking,
    downloading: updateState.downloading,
    progress: updateState.progress,
    lastCheck: updateState.lastCheck,
    lastError: updateState.lastError,
    target: updateState.target,
    downloadKind: updateState.download?.kind || '',
  };
}

function emitUpdate(type, extra = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try { mainWindow.webContents.send('update:event', { type, state: publicUpdateState(), ...extra }); } catch (_) {}
}

async function doCheck({ quiet = false } = {}) {
  if (updateState.checking) return updateState.target;
  if (updateState.downloading) return updateState.target;
  updateState.checking = true;
  updateState.lastError = '';
  emitUpdate('checking');
  const runner = U.createCurlRunner();
  updateState.runner = runner;
  try {
    const settings = U.getUpdateSettings(db);
    const target = await U.checkForUpdate({
      currentVersion: app.getVersion(),
      net: settings.net,
      runtime: updateRuntime(),
      curlImpl: runner.curlImpl,
    });
    updateState.target = target;
    updateState.lastCheck = new Date().toISOString();
    emitUpdate('checked', { target });
    return target;
  } catch (err) {
    updateState.lastError = err?.message || '检查更新失败';
    emitUpdate('error', { message: updateState.lastError });
    if (!quiet) throw err;
    return null;
  } finally {
    updateState.checking = false;
    updateState.runner = null;
    emitUpdate('idle');
  }
}

async function doDownload() {
  if (updateState.checking || updateState.downloading) throw new Error('正在检查或下载更新，请稍候');
  const target = updateState.target || await doCheck({ quiet: false });
  if (!target?.hasUpdate) return { ok: false, alreadyLatest: true };
  updateState.downloading = true;
  updateState.lastError = '';
  updateState.progress = { phase: 'prepare', percent: 0, label: '正在准备下载…' };
  const runner = U.createCurlRunner();
  updateState.runner = runner;
  emitUpdate('downloading');
  let download = null;
  try {
    const settings = U.getUpdateSettings(db);
    download = await U.downloadUpdate({
      target,
      net: settings.net,
      curlImpl: runner.curlImpl,
      onProgress: (p) => {
        updateState.progress = p;
        emitUpdate('progress', p);
      },
    });
    updateState.download = download;
    updateState.progress = null;
    emitUpdate('downloaded', { kind: download.kind });
    return { ok: true, kind: download.kind, size: download.size || 0 };
  } catch (err) {
    U.cleanupTempDir(download?.tempDir);
    updateState.download = null;
    updateState.lastError = runner.canceled ? '已取消更新下载' : (err?.message || '下载更新失败');
    emitUpdate('error', { message: updateState.lastError });
    throw err;
  } finally {
    updateState.downloading = false;
    updateState.runner = null;
    updateState.progress = null;
    emitUpdate('idle');
  }
}

async function doInstall() {
  if (!updateState.download) throw new Error('请先下载更新包');
  // 端到端测试可跳过真实拉起安装器，只验证下载、校验与安装触发链路
  if (process.env.FAMILY_SHELF_UPDATE_MOCK_INSTALL === '1') {
    emitUpdate('installing', { kind: updateState.download.kind, mock: true });
    return { ok: true, kind: updateState.download.kind, restarting: false, mock: true };
  }
  const res = await U.installUpdate({
    download: updateState.download,
    runtime: updateRuntime(),
    quit: (kind) => {
      updateQuitKind = kind;
      app.quit();
    },
  });
  emitUpdate('installing', { kind: res.kind });
  return res;
}

function dataDirectory() {
  if (process.env.FAMILY_SHELF_DATA) return path.resolve(process.env.FAMILY_SHELF_DATA);
  return path.join(app.getPath('userData'), 'data');
}

async function startServer() {
  const dataDir = dataDirectory();
  const created = createApp({ dataDir });
  createdApp = created;
  db = created.db;
  await new Promise((resolve, reject) => {
    // 绑定 0.0.0.0 以便同一家庭 WiFi 下的手机扫码录入；受限环境回退本机回环
    const server = created.app.listen(0, '0.0.0.0', () => resolve(server));
    server.on('error', (err) => {
      if (err.code === 'EADDRNOTAVAIL' || err.code === 'EACCES') {
        const fallback = created.app.listen(0, '127.0.0.1', () => resolve(fallback));
        fallback.on('error', reject);
        httpServer = fallback;
      } else reject(err);
    });
    httpServer = server;
  });
  const port = httpServer.address().port;
  created.app.locals.mobilePort = port;
  serverInfo = { port, dataDir, url: `http://127.0.0.1:${port}`, lanUrl: lanUrlFor(port) };
  return serverInfo;
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: '#f4eee3',
    title: '家藏书架',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  // 自动化测试可设置 FAMILY_SHELF_HIDE_WINDOW=1 隐藏主窗口，生产默认照常显示
  mainWindow.once('ready-to-show', () => {
    if (process.env.FAMILY_SHELF_HIDE_WINDOW !== '1') mainWindow.show();
  });
  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!serverInfo || !url.startsWith(serverInfo.url)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.loadURL(serverInfo.url);
  if (isDev && process.env.FAMILY_SHELF_DEVTOOLS === '1') mainWindow.webContents.openDevTools({ mode: 'detach' });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      await startServer();
    } catch (err) {
      console.error('Failed to start local server', err);
      app.quit();
      return;
    }

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      const allowed = permission === 'media' || permission === 'clipboard-sanitized-write';
      callback(allowed && serverInfo && webContents.getURL().startsWith(serverInfo.url));
    });
    session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
      return permission === 'media' && Boolean(serverInfo && webContents && webContents.getURL().startsWith(serverInfo.url));
    });

    ipcMain.handle('app:info', () => ({
      version: app.getVersion(),
      dataDir: serverInfo.dataDir,
      port: serverInfo.port,
      packaged: app.isPackaged,
    }));
    ipcMain.handle('app:open-data-dir', async () => {
      const err = await shell.openPath(serverInfo.dataDir);
      return { ok: !err, error: err || null };
    });
    ipcMain.handle('app:print', async () => {
      if (!mainWindow) return { ok: false };
      await new Promise((resolve) => mainWindow.webContents.print({ printBackground: true }, () => resolve()));
      return { ok: true };
    });
    ipcMain.handle('app:export-pdf', async (event, opts = {}) => {
      const win = BrowserWindow.fromWebContents(event.sender) || mainWindow;
      if (!win) return { ok: false, error: '窗口不可用' };
      let filePath = process.env.FAMILY_SHELF_PDF_PATH || '';
      if (!filePath) {
        const safeName = String(opts.defaultName || '阅读报告.pdf').replace(/[\\/:*?"<>|]/g, '-');
        const result = await dialog.showSaveDialog(win, {
          title: '导出阅读报告 PDF',
          defaultPath: path.join(app.getPath('documents'), safeName),
          filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
        });
        if (result.canceled || !result.filePath) return { ok: false, canceled: true };
        filePath = result.filePath;
      }
      try {
        const data = await win.webContents.printToPDF({ printBackground: true, landscape: opts.landscape !== false, pageSize: 'A4' });
        fs.writeFileSync(filePath, data);
        return { ok: true, filePath };
      } catch (err) {
        return { ok: false, error: err.message || '导出 PDF 失败' };
      }
    });

    ipcMain.handle('update:state', () => publicUpdateState());
    ipcMain.handle('update:settings', () => U.getUpdateSettings(db));
    ipcMain.handle('update:set-settings', (event, body) => {
      const saved = U.setUpdateSettings(db, body || {});
      if (saved.autoCheck && !updateState.lastCheck) setTimeout(() => doCheck({ quiet: true }), 1500);
      return saved;
    });
    ipcMain.handle('update:check', () => doCheck({ quiet: false }));
    ipcMain.handle('update:download', () => doDownload());
    ipcMain.handle('update:install', () => doInstall());
    ipcMain.handle('update:cancel', () => {
      updateState.runner?.cancel();
      return { ok: true };
    });

    createWindow();

    // 启动时静默检查更新（非阻塞、失败不打扰用户）；测试环境可通过环境变量关闭
    if (process.env.FAMILY_SHELF_NO_UPDATE_CHECK !== '1' && U.getUpdateSettings(db).autoCheck) {
      setTimeout(() => doCheck({ quiet: true }), 6000);
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('will-quit', () => {
    try { updateState.runner?.cancel(); } catch { /* ignore */ }
    if (updateQuitKind === 'patch' && updateState.download) {
      try { U.cleanupTempDir(updateState.download.tempDir); } catch { /* ignore */ }
    }
    try { createdApp?.app?.locals?.backupManager?.close(); } catch { /* ignore */ }
    try { if (httpServer) httpServer.close(); } catch { /* ignore */ }
    try { if (db) db.close(); } catch { /* ignore */ }
  });
}
