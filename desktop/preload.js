'use strict'
// The only bridge between the page and the system.

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  send: msg => ipcRenderer.send('engine', msg),
  onMessage: fn => ipcRenderer.on('engine', (e, msg) => fn(msg)),
  copy: text => ipcRenderer.send('copy', String(text)),
  saveFile: (name, text) => ipcRenderer.invoke('saveFile', name, text),
  openFile: kind => ipcRenderer.invoke('openFile', kind),
  appSetting: (key, value) => ipcRenderer.send('appSetting', key, value),
})
