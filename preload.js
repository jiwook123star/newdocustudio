'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const path = require('path');

contextBridge.exposeInMainWorld('docuStudioAPI', {
  isElectron: true,
  getAppMeta: () => ipcRenderer.invoke('app:get-meta'),
  saveFile: (payload) => ipcRenderer.invoke('dialog:save-file', payload),
  openFile: (options) => ipcRenderer.invoke('dialog:open-file', options),
  getAssetPaths: () => ({
    pdfWorkerSrc: path.join(__dirname, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.js')
  })
});
