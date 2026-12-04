const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // events from main
  onFileOpened: (cb) => ipcRenderer.on('file:opened', (_e, data) => cb(data)),
  onFileError: (cb) => ipcRenderer.on('file:error', (_e, msg) => cb(msg)),

  // commands
  openFileDialog: () => ipcRenderer.invoke('file:openDialog'),
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  getRecent: () => ipcRenderer.invoke('recent:get'),
  showInFolder: (p) => ipcRenderer.invoke('shell:showInFolder', p),
  notifyOpened: (p) => ipcRenderer.send('file:did-open', p),
});
