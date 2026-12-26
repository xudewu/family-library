'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, ipcMain, shell, session, dialog } = require('electron');
const { createApp } = require('../server/app.cjs');
const { lanUrlFor } = require('../server/mobile.cjs');

const isDev = !app.isPackaged;

let mainWindow = null;
let httpServer = null;
let serverInfo = null;
let db = null;
let createdApp = null;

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
  mainWindow.once('ready-to-show', () => mainWindow.show());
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

    createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('will-quit', () => {
    try { createdApp?.app?.locals?.backupManager?.close(); } catch { /* ignore */ }
    try { if (httpServer) httpServer.close(); } catch { /* ignore */ }
    try { if (db) db.close(); } catch { /* ignore */ }
  });
}
