'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('familyShelf', {
  isDesktop: true,
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke('app:info'),
  openDataDir: () => ipcRenderer.invoke('app:open-data-dir'),
  print: () => ipcRenderer.invoke('app:print'),
  exportPdf: (opts) => ipcRenderer.invoke('app:export-pdf', opts),
  getUpdateState: () => ipcRenderer.invoke('update:state'),
  getUpdateSettings: () => ipcRenderer.invoke('update:settings'),
  setUpdateSettings: (body) => ipcRenderer.invoke('update:set-settings', body),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  cancelUpdate: () => ipcRenderer.invoke('update:cancel'),
  onUpdateEvent: (handler) => {
    const listener = (event, payload) => handler(payload);
    ipcRenderer.on('update:event', listener);
    return () => ipcRenderer.removeListener('update:event', listener);
  },
});
