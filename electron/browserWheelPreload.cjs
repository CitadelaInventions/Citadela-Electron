const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('browserWheel', {
  onShow(callback) { ipcRenderer.on('browser-wheel:show', (_event, data) => callback(data)); },
  onDismiss(callback) { ipcRenderer.on('browser-wheel:dismiss', () => callback()); },
  select(token, action) { return ipcRenderer.invoke('browser-wheel:select', token, action); },
});
