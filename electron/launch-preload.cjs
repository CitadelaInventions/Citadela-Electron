const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('citadelaLaunch', {
  onStatus(callback) {
    ipcRenderer.on('launch:status', (_event, step) => callback(step));
  },
});
