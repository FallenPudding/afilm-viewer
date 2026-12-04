const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('imagePicker', {
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  chooseFolder: (title, previousFolder) => ipcRenderer.invoke('folder:choose', title, previousFolder),
  listImages: (folder) => ipcRenderer.invoke('images:list', folder),
  getExif: (filePath) => ipcRenderer.invoke('images:exif', filePath),
  getThumbnail: (filePath) => ipcRenderer.invoke('images:thumbnail', filePath),
  getRawPreview: (filePath) => ipcRenderer.invoke('images:raw-preview', filePath),
  getCopiedStatus: (files, destination) => ipcRenderer.invoke('images:copied-status', { files, destination }),
  copyImages: (files, destination, copyMode) => ipcRenderer.invoke('images:copy', { files, destination, copyMode }),
  onCopyProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on('copy:progress', listener);
    return () => ipcRenderer.removeListener('copy:progress', listener);
  }
});
