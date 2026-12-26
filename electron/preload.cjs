'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('familyShelf', {
  isDesktop: true,
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke('app:info'),
  openDataDir: () => ipcRenderer.invoke('app:open-data-dir'),
  print: () => ipcRenderer.invoke('app:print'),
  exportPdf: (opts) => ipcRenderer.invoke('app:export-pdf', opts),
});
