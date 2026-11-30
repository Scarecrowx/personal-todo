const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const { createLanServer } = require('../server/lanServer.cjs');

let win = null;
let lan = null;
let lanPin = '';

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#f3f3f3',
    titleBarStyle: 'hiddenInset',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl);
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------- WebDAV 转发：主进程无 CORS 限制 ----------
ipcMain.handle('http:request', async (_e, req) => {
  try {
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      redirect: 'follow',
    });
    const body = await res.text();
    const headers = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    return { status: res.status, body, headers };
  } catch (err) {
    return { status: 0, body: '', headers: {}, error: String(err && err.message ? err.message : err) };
  }
});

// ---------- 局域网服务 ----------
ipcMain.handle('lan:start', async (_e, opts) => {
  try {
    lanPin = String(opts.pin || '123456');
    if (!lan) {
      lan = createLanServer({
        dir: path.join(app.getPath('userData'), 'lan'),
        port: Number(opts.port) || 51789,
        pin: lanPin,
        deviceId: opts.deviceId,
      });
    }
    const r = await lan.start();
    return { ok: true, port: r.port, addresses: r.addresses };
  } catch (err) {
    return { ok: false, port: 0, addresses: [], error: String(err && err.message ? err.message : err) };
  }
});

ipcMain.handle('lan:stop', async () => {
  if (lan) await lan.stop();
  return { ok: true };
});

ipcMain.handle('lan:status', async () => {
  if (!lan) return { running: false, port: 0, addresses: [], stored: 0 };
  return lan.status();
});

ipcMain.handle('lan:push', async (_e, ops) => {
  if (!lan) return { ok: false, stored: 0 };
  const n = lan.append(ops);
  return { ok: true, stored: lan.status().stored, accepted: n };
});

ipcMain.handle('lan:pull', async (_e, since) => {
  if (!lan) return { ops: [], cursor: 0 };
  return lan.getOps(Number(since) || 0);
});
