const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pw', {
  roadmaps: {
    list: () => ipcRenderer.invoke('roadmaps:list'),
    save: (r) => ipcRenderer.invoke('roadmaps:save', r),
    remove: (id) => ipcRenderer.invoke('roadmaps:delete', id),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },
  ai: {
    generate: (args) => ipcRenderer.invoke('ai:generate', args),
    refine: (args) => ipcRenderer.invoke('ai:refine', args),
    explain: (args) => ipcRenderer.invoke('ai:explain', args),
    cancel: (requestId) => ipcRenderer.invoke('ai:cancel', requestId),
    onEvent: (cb) => {
      const fn = (_e, data) => cb(data);
      ipcRenderer.on('ai:event', fn);
      return () => ipcRenderer.removeListener('ai:event', fn);
    },
  },
  auth: {
    login: () => ipcRenderer.invoke('auth:login'),
    sendCode: (code) => ipcRenderer.invoke('auth:code', code),
    cancel: () => ipcRenderer.invoke('auth:cancel'),
    logout: () => ipcRenderer.invoke('auth:logout'),
    onProgress: (cb) => {
      const fn = (_e, data) => cb(data);
      ipcRenderer.on('auth:progress', fn);
      return () => ipcRenderer.removeListener('auth:progress', fn);
    },
  },
  file: {
    export: (args) => ipcRenderer.invoke('file:export', args),
    import: () => ipcRenderer.invoke('file:import'),
  },
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  win: {
    minimize: () => ipcRenderer.send('win:minimize'),
    maximize: () => ipcRenderer.send('win:maximize'),
    close: () => ipcRenderer.send('win:close'),
  },
});
