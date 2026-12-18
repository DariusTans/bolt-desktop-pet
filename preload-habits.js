// Preload for the activity log window (บันทึกกิจกรรม).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('habits', {
  list: (date) => ipcRenderer.invoke('habits:list', date),
  save: (input) => ipcRenderer.invoke('habits:save', input),
  remove: (slot) => ipcRenderer.invoke('habits:remove', slot),
  onChanged: (cb) => ipcRenderer.on('habits:changed', () => cb()),
});
