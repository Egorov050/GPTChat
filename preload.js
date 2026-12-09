const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('chat', {
  glossary: query => ipcRenderer.invoke('chat:glossary', query),
  command: (name, value) => ipcRenderer.invoke('chat:command', name, value),
  pcm: buffer => ipcRenderer.send('chat:pcm', new Uint8Array(buffer)),
  listen: (name, callback) => { if (['state', 'delta', 'status', 'transcript', 'limit', 'install', 'pointer', 'speech-models', 'focus-composer'].includes(name)) ipcRenderer.on('chat:' + name, (_e, value) => callback(value)); }
});
