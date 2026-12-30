const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('playbackApi', {
  selectVideos: () => ipcRenderer.invoke('dialog:select-videos'),
  selectBlackoutImage: () => ipcRenderer.invoke('dialog:select-blackout-image'),
  selectBgMusic: () => ipcRenderer.invoke('dialog:select-bg-music'),
  getLocalIp: () => ipcRenderer.invoke('network:get-ip'),
  getMobileUrl: () => ipcRenderer.invoke('network:get-mobile-url'),
  getState: () => ipcRenderer.invoke('engine:get-state'),
  sendCommand: (command) => ipcRenderer.invoke('engine:command', command),
  setTransitionDuration: (durationMs) => ipcRenderer.invoke('engine:set-transition-duration', durationMs),
  setVolume: (volume) => ipcRenderer.invoke('engine:set-volume', volume),
  seekCurrent: (timeSeconds) => ipcRenderer.invoke('engine:seek-current', timeSeconds),
  toggleOutput: () => ipcRenderer.invoke('output:toggle'),
  removePlaylistItem: (index) => ipcRenderer.invoke('engine:remove-item', index),
  reorderPlaylistItem: (fromIndex, toIndex) => ipcRenderer.invoke('engine:reorder-item', { fromIndex, toIndex }),
  onState: (callback) => {
    const handler = (_, payload) => callback(payload);
    ipcRenderer.on('engine:state', handler);
    return () => ipcRenderer.removeListener('engine:state', handler);
  },
  onOutputTransition: (callback) => {
    const handler = (_, payload) => callback(payload);
    ipcRenderer.on('output:transition', handler);
    return () => ipcRenderer.removeListener('output:transition', handler);
  },
  onOutputStop: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('output:stop', handler);
    return () => ipcRenderer.removeListener('output:stop', handler);
  },
  onSeekCurrent: (callback) => {
    const handler = (_, payload) => callback(payload);
    ipcRenderer.on('output:seek-current', handler);
    return () => ipcRenderer.removeListener('output:seek-current', handler);
  },
  notifyOutputReady: () => ipcRenderer.send('output:ready'),
  notifyOutputProgress: (payload) => ipcRenderer.send('output:progress', payload),
  notifyTransitionComplete: (payload) => ipcRenderer.send('output:transition-complete', payload),
  notifyVideoEnded: () => ipcRenderer.send('output:ended')
});
