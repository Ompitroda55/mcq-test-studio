const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  openCsvDialog: () => ipcRenderer.invoke('dialog:openCsv'),
  saveCsvDialog: (defaultName, content) =>
    ipcRenderer.invoke('dialog:saveCsv', { defaultName, content }),
  loadSampleCsv: () => ipcRenderer.invoke('app:loadSample'),
  onMenuOpenCsv: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('menu:open-csv', listener);
    return () => ipcRenderer.removeListener('menu:open-csv', listener);
  },
  platform: process.platform
});
