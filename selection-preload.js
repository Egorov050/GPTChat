const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('selection', { finish: points => ipcRenderer.send('screenshot:selection', points) });
