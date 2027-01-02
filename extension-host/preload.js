const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hostBridge', {
  ready: () => ipcRenderer.send('ext-host:ready'),
  send: (envelope) => ipcRenderer.send('ext-host:message', envelope),
  onMessage: (callback) => ipcRenderer.on('ext-host:message', (_, envelope) => callback(envelope)),
});
