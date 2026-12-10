// Preload for the schedule window (เพิ่มกำหนดการ).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('schedule', {
  list: () => ipcRenderer.invoke('schedule:list'),
  add: (input) => ipcRenderer.invoke('schedule:add', input),
  remove: (id) => ipcRenderer.invoke('schedule:remove', id),
  openFile: () => ipcRenderer.send('schedule:open-file'),
  onChanged: (cb) => ipcRenderer.on('schedule:changed', () => cb()),
});
