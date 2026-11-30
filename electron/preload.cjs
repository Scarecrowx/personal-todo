const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('todoBridge', {
  isElectron: true,
  platform: process.platform,
  http: (req) => ipcRenderer.invoke('http:request', req),
  lanStart: (opts) => ipcRenderer.invoke('lan:start', opts),
  lanStop: () => ipcRenderer.invoke('lan:stop'),
  lanStatus: () => ipcRenderer.invoke('lan:status'),
  lanPush: (ops) => ipcRenderer.invoke('lan:push', ops),
  lanPull: (since) => ipcRenderer.invoke('lan:pull', since),
});
