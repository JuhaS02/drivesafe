'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  search: (q) => ipcRenderer.invoke('search', q),
  placeNames: (points) => ipcRenderer.invoke('placeNames', points),
  reverse: (p) => ipcRenderer.invoke('reverse', p),
  planTrip: (req) => ipcRenderer.invoke('planTrip', req),
});
