'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  search: (q, explicit) => ipcRenderer.invoke('search', q, explicit),
  placeNames: (points) => ipcRenderer.invoke('placeNames', points),
  reverse: (p) => ipcRenderer.invoke('reverse', p),
  planTrip: (req) => ipcRenderer.invoke('planTrip', req),
});
