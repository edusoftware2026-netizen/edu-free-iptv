const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('DesktopBridge', {
  isDesktop: true,
  platform: process.platform,
  quit: () => ipcRenderer.invoke('app:quit'),
  writeLogBatch: (batch) => ipcRenderer.invoke('log:writeBatch', batch),
  readLog: () => ipcRenderer.invoke('log:read'),
  clearLog: () => ipcRenderer.invoke('log:clear'),
  fetchText: (url, opts) => ipcRenderer.invoke('http:fetchText', url, opts),
  player: {
    getInfo: () => ipcRenderer.invoke('player:getInfo'),
    play: (opts) => ipcRenderer.invoke('player:play', opts),
    stop: () => ipcRenderer.invoke('player:stop'),
    pause: () => ipcRenderer.invoke('player:pause'),
    resume: () => ipcRenderer.invoke('player:resume'),
    seek: (positionMs) => ipcRenderer.invoke('player:seek', positionMs),
    setLayout: (rect) => ipcRenderer.invoke('player:setLayout', rect),
    setVisibility: (visible) => ipcRenderer.invoke('player:setVisibility', visible),
    getCurrentPosition: () => ipcRenderer.invoke('player:getPosition'),
    getDuration: () => ipcRenderer.invoke('player:getDuration'),
    openVlc: (url, title, bounds, freeWindow) => ipcRenderer.invoke('player:openVlc', url, title, bounds, freeWindow),
    onEvent: (cb) => {
      const handler = (_e, payload) => cb(payload);
      ipcRenderer.on('player:event', handler);
      return () => ipcRenderer.removeListener('player:event', handler);
    },
  },
});