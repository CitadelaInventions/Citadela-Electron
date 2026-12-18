const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('citadelaLaunch', {
  onIntro(callback) { ipcRenderer.once('launch:intro', () => callback()); },
  introduced() { ipcRenderer.send('launch:introduced'); },
  finished() { ipcRenderer.send('launch:finished'); },
  onStatus(callback) {
    ipcRenderer.on('launch:status', (_event, step) => callback(step));
  },
});
