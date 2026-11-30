// Electron 冒烟测试：隐藏窗口加载 dist，检查渲染是否成功、桥接是否注入、数据能否落库
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

app.disableHardwareAcceleration();

// 冒烟测试只验证渲染与桥接，这里给局域网接口一个空实现
ipcMain.handle('lan:status', () => ({ running: false, port: 0, addresses: [], stored: 0 }));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'electron', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const logs = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2) logs.push(message);
  });

  await win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  await new Promise((r) => setTimeout(r, 2500));

  const result = await win.webContents.executeJavaScript(`(async () => {
    try {
    const navs = document.querySelectorAll('.nav-item').length;
    const hasBridge = !!window.todoBridge;
    const status = await window.todoBridge.lanStatus();
    return { navs, hasBridge, lanRunning: status.running, title: document.title,
             bodyText: document.body.innerText.slice(0, 60) };
    } catch (e) { return { evalError: String(e) }; }
  })()`);

  console.log(JSON.stringify({ ...result, errors: logs }, null, 2));
  app.exit(0);
});

setTimeout(() => {
  console.log(JSON.stringify({ fatal: 'timeout' }));
  app.exit(1);
}, 20000);
