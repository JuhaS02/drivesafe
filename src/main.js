'use strict';

const { app, BrowserWindow, ipcMain, net, shell, session } = require('electron');
const path = require('path');
const { createHttp } = require('./services/http');
const geocode = require('./services/geocode');
const { planTrip } = require('./services/planner');

// Finnish date/time formats in date and time inputs regardless of the Windows display language.
app.commandLine.appendSwitch('lang', 'fi-FI');

const http = createHttp((url, opts) => net.fetch(url, opts));

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    title: 'Drivesafe',
    backgroundColor: '#f6f7f9',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Open external links (map attribution, Fintraffic) in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (/^https:\/\//.test(url)) shell.openExternal(url);
    }
  });
}

const wrap = (fn) => async (_e, ...args) => {
  try {
    return { ok: true, data: await fn(...args) };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
};

ipcMain.handle('search', wrap((q, explicit) => geocode.search(http, q, !!explicit)));
ipcMain.handle('placeNames', wrap((points) => geocode.placeNames(http, points)));
ipcMain.handle('reverse', wrap((p) => geocode.quickPlaceName(http, p.lat, p.lon)));
ipcMain.handle('planTrip', wrap((req) => planTrip(http, req)));

app.whenReady().then(() => {
  // OpenStreetMap's tile policy asks apps to identify themselves with their own User-Agent.
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['https://tile.openstreetmap.org/*'] }, (details, cb) => {
    details.requestHeaders['User-Agent'] = 'Drivesafe/1.0 (Electron desktop app)';
    cb({ requestHeaders: details.requestHeaders });
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
