'use strict';
/**
 * ToDo 本地宿主（替代 Electron 主进程）
 *
 * 为什么不打包 Chromium：Electron 的 electron.exe 单个就 180 MB，加 locales 41 MB，
 * 整个目录 269 MB。这里改成「Node 单文件运行时 + 系统自带 Edge/WebView2」：
 *   Node 负责 静态文件、WebDAV 转发、局域网服务、打开应用窗口
 *   页面跑在 Edge 的应用窗口里（同一台机器一定有，Win10/11 预装）
 * 结果是一个 exe（约 84 MB）就能跑，功能与 Electron 版一致。
 *
 * 页面侧仍然看到 window.todoBridge，接口与 electron/preload.cjs 完全一致，
 * 所以前端不需要区分运行环境。
 */
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createLanServer } = require('../server/lanServer.cjs');

let sea = null;
try {
  sea = require('node:sea');
} catch {
  sea = null;
}

const IS_SEA = !!sea && typeof sea.isSea === 'function' && sea.isSea();
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'ToDo');
const PROFILE_DIR = path.join(DATA_DIR, 'browser');
const LAN_DIR = path.join(DATA_DIR, 'lan');
const LOG_FILE = path.join(DATA_DIR, 'host.log');
const PORT_CANDIDATES = [51820, 51821, 51822, 51823];

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(LAN_DIR, { recursive: true });

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}`;
  try {
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch {
    /* 日志失败不影响主流程 */
  }
}

// 打包后是 GUI 子系统（没有控制台），stdout 句柄无效。
// 任何模块往 stdout 写（局域网服务就有一句 console.log）都可能抛 EBADF 把进程带崩，
// 所以把所有 console 调用改写到日志文件。
for (const level of ['log', 'info', 'warn', 'error', 'debug', 'trace']) {
  console[level] = (...args) =>
    log(`[${level}]`, ...args.map((a) => (typeof a === 'string' ? a : safeString(a))));
}

function safeString(v) {
  try {
    return typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
  } catch {
    return '[unserializable]';
  }
}

// ---------------------------------------------------------------- 静态资源

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function assetKeys() {
  if (!IS_SEA) return [];
  try {
    return sea.getAssetKeys();
  } catch {
    return [];
  }
}

function readAsset(key) {
  if (IS_SEA) {
    try {
      return Buffer.from(sea.getAsset(key));
    } catch {
      return null;
    }
  }
  const file = path.join(ROOT, 'dist', key);
  if (!file.startsWith(path.join(ROOT, 'dist'))) return null;
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
}

const BRIDGE_JS = `
(function () {
  if (window.todoBridge) return;
  async function call(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body === undefined ? null : body),
      keepalive: true,
    });
    return res.json();
  }
  window.todoBridge = {
    isElectron: true,
    platform: 'win32',
    host: 'toDo-host/1',
    http: (req) => call('/__todo/http', req),
    lanStart: (opts) => call('/__todo/lan/start', opts),
    lanStop: () => call('/__todo/lan/stop'),
    lanStatus: () => call('/__todo/lan/status'),
    lanPush: (ops) => call('/__todo/lan/push', ops),
    lanPull: (since) => call('/__todo/lan/pull', since),
  };
  // 心跳：宿主据此判断窗口是否还开着，页面关了宿主就退出
  const beat = () => { fetch('/__todo/ping', { method: 'POST', keepalive: true }).catch(() => {}); };
  beat();
  setInterval(beat, 4000);
  window.addEventListener('pagehide', () => {
    try { navigator.sendBeacon('/__todo/closing'); } catch (e) {}
  });
})();
`;

// ---------------------------------------------------------------- 转发与局域网

let lastPing = Date.now();
let sawPing = false;
let closing = false;
let lan = null;

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 32 * 1024 * 1024) {
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}

/** WebDAV 等外部请求：宿主进程不受 CORS 限制，支持 PROPFIND 等任意方法 */
function proxy(req) {
  return new Promise((resolve) => {
    let target;
    try {
      target = new URL(req.url);
    } catch {
      resolve({ status: 0, body: '', headers: {}, error: 'URL 无效' });
      return;
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      resolve({ status: 0, body: '', headers: {}, error: '只支持 http/https' });
      return;
    }
    const headers = { ...(req.headers || {}) };
    delete headers.host;
    delete headers['content-length'];
    delete headers.connection;
    const mod = target.protocol === 'https:' ? https : http;
    const upstream = mod.request(
      target,
      { method: req.method || 'GET', headers, timeout: 30000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const out = {};
          for (const [k, v] of Object.entries(res.headers)) out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8'), headers: out });
        });
        res.on('error', (e) => resolve({ status: 0, body: '', headers: {}, error: e.message }));
      },
    );
    upstream.on('timeout', () => upstream.destroy(new Error('请求超时')));
    upstream.on('error', (e) => resolve({ status: 0, body: '', headers: {}, error: e.message }));
    if (req.body) upstream.write(req.body);
    upstream.end();
  });
}

async function handleBridge(req, res, pathname) {
  if (pathname === '/__todo/ping') {
    lastPing = Date.now();
    sawPing = true;
    res.writeHead(204).end();
    return true;
  }
  if (pathname === '/__todo/closing') {
    closing = true;
    res.writeHead(204).end();
    return true;
  }
  if (pathname === '/__todo/version') {
    sendJson(res, 200, { ok: true, app: 'ToDo', host: 'node', sea: IS_SEA });
    return true;
  }

  const raw = await readBody(req);
  let body = null;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      sendJson(res, 400, { error: '请求体不是 JSON' });
      return true;
    }
  }

  if (pathname === '/__todo/http') {
    if (!body || !body.url) {
      sendJson(res, 400, { status: 0, body: '', headers: {}, error: '缺少 url' });
      return true;
    }
    const result = await proxy(body);
    sendJson(res, 200, result);
    return true;
  }

  if (pathname === '/__todo/lan/start') {
    try {
      const pin = String((body && body.pin) || '123456');
      if (!lan) {
        lan = createLanServer({
          dir: LAN_DIR,
          port: Number((body && body.port) || 51789),
          pin,
          deviceId: (body && body.deviceId) || 'unknown',
        });
      }
      const r = await lan.start();
      sendJson(res, 200, { ok: true, port: r.port, addresses: r.addresses });
    } catch (err) {
      sendJson(res, 200, { ok: false, port: 0, addresses: [], error: String(err && err.message ? err.message : err) });
    }
    return true;
  }

  if (pathname === '/__todo/lan/stop') {
    if (lan) await lan.stop();
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === '/__todo/lan/status') {
    sendJson(res, 200, lan ? lan.status() : { running: false, port: 0, addresses: [], stored: 0 });
    return true;
  }

  if (pathname === '/__todo/lan/push') {
    if (!lan) {
      sendJson(res, 200, { ok: false, stored: 0 });
      return true;
    }
    const accepted = lan.append(Array.isArray(body) ? body : []);
    sendJson(res, 200, { ok: true, stored: lan.status().stored, accepted });
    return true;
  }

  if (pathname === '/__todo/lan/pull') {
    sendJson(res, 200, lan ? lan.getOps(Number(body) || 0) : { ops: [], cursor: 0 });
    return true;
  }

  sendJson(res, 404, { error: 'not found' });
  return true;
}

// ---------------------------------------------------------------- 窗口

/** 启动失败时给用户一个可见提示（GUI 子系统没有控制台，错误不能只写日志） */
function notify(title, detail) {
  try {
    const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const file = path.join(DATA_DIR, 'startup-error.html');
    fs.writeFileSync(
      file,
      `<!doctype html><meta charset="utf-8"><title>ToDo</title>
<body style="font:15px/1.8 'Segoe UI',system-ui;margin:40px 44px;color:#1f2328">
<h2 style="font-size:17px;margin:0 0 12px">${esc(title)}</h2>
<p style="margin:0 0 18px">${esc(detail)}</p>
<p style="color:#57606a;font-size:13px;margin:0">日志：${esc(LOG_FILE)}</p></body>`,
      'utf8',
    );
    const edge = findEdge();
    const target = edge ? `file:///${file.replace(/\\/g, '/')}` : file;
    const args = edge ? [`--app=${target}`, '--window-size=600,360'] : [target];
    const p = spawn(edge || 'explorer.exe', args, { stdio: 'ignore', detached: true, windowsHide: true });
    p.on('error', () => {});
    p.unref();
  } catch {
    /* 提示失败不影响退出 */
  }
}

function findEdge() {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || '';
}

function openWindow(url) {
  const edge = findEdge();
  if (!edge) return null;
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const args = [
    `--app=${url}`,
    `--user-data-dir=${PROFILE_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=msEdgeSidebarV2,msEdgeShoppingAssistant',
    '--window-size=1180,780',
  ];
  const debugPort = process.env.TODO_DEBUG_PORT;
  if (debugPort) args.push(`--remote-debugging-port=${debugPort}`);
  const child = spawn(edge, args, { stdio: 'ignore', windowsHide: false });
  child.on('error', (e) => log('启动浏览器失败', e.message));
  return child;
}

// ---------------------------------------------------------------- 启动

function probe(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/__todo/version', timeout: 600 }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data).app === 'ToDo');
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function main() {
  // 已经开着就不重复起进程，直接把窗口叫回来
  const running = await probe(51820);
  if (running) {
    log('已有实例在运行，打开窗口');
    openWindow('http://127.0.0.1:51820/');
    return;
  }

  let server = null;
  let port = 0;
  for (const p of PORT_CANDIDATES) {
    const s = http.createServer(onRequest);
    const ok = await new Promise((resolve) => {
      s.once('error', () => resolve(false));
      s.listen(p, '127.0.0.1', () => resolve(true));
    });
    if (ok) {
      server = s;
      port = p;
      break;
    }
    s.close();
  }
  if (!server) {
    log('端口都被占用，退出');
    notify('ToDo 没能启动', '本地端口 51820–51823 都被其他程序占用了。请关闭占用端口的程序后重试，或重启电脑。');
    process.exit(1);
  }

  const url = `http://127.0.0.1:${port}/`;
  log(`宿主启动 ${url}  sea=${IS_SEA}  data=${DATA_DIR}`);

  const child = openWindow(url);
  if (!child) {
    log('未找到 Edge，改用系统默认浏览器');
    // 用 explorer 打开链接：不经过 cmd，不会再闪一个控制台窗口
    try {
      const p = spawn('explorer.exe', [url], { stdio: 'ignore', detached: true, windowsHide: true });
      p.on('error', (e) => log('打开浏览器失败', e.message));
      p.unref();
    } catch (e) {
      log('打开浏览器失败', e.message);
    }
  }

  // 页面每 4 秒心跳一次；连续 20 秒没有心跳说明窗口已关，宿主退出
  const timer = setInterval(() => {
    const idle = Date.now() - lastPing;
    if (sawPing && (closing || idle > 20000)) {
      clearInterval(timer);
      log('窗口已关闭，宿主退出');
      shutdown(server);
    }
  }, 4000);
  timer.unref?.();

  // 兜底：窗口一直没连上（Edge 被卸载 / 被策略拦），一分钟后退，避免留下后台进程
  const watchdog = setTimeout(() => {
    if (!sawPing) {
      log('窗口未连接，宿主退出');
      shutdown(server);
    }
  }, 60000);
  watchdog.unref?.();
}

function shutdown(server) {
  try {
    if (lan) lan.stop();
  } catch {
    /* ignore */
  }
  try {
    server.close(() => process.exit(0));
  } catch {
    process.exit(0);
  }
  setTimeout(() => process.exit(0), 1500).unref?.();
}

function onRequest(req, res) {
  const pathname = (req.url || '/').split('?')[0];

  if (pathname === '/__todo/bridge.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(BRIDGE_JS);
    return;
  }

  if (pathname.startsWith('/__todo/')) {
    handleBridge(req, res, pathname).catch((err) => {
      log('bridge 失败', err && err.message);
      try {
        sendJson(res, 500, { error: String(err && err.message) });
      } catch {
        /* ignore */
      }
    });
    return;
  }

  // 静态资源
  let key = decodeURIComponent(pathname).replace(/^\/+/, '');
  if (!key) key = 'index.html';
  if (key.startsWith('assets/')) {
    const buf = readAsset(key);
    if (!buf) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(key)] || 'application/octet-stream',
      'cache-control': 'public, max-age=31536000, immutable',
    });
    res.end(buf);
    return;
  }

  const html = readAsset('index.html');
  if (!html) {
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('找不到页面资源，请重新构建（npm run build）');
    return;
  }
  // 在应用脚本之前注入桥接脚本
  const injected = html
    .toString('utf8')
    .replace('<head>', `<head><script src="/__todo/bridge.js"></script>`);
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(injected);
}

main().catch((err) => {
  log('宿主异常', err && err.stack ? err.stack : String(err));
  notify('ToDo 启动时出错', (err && err.message ? err.message : String(err)) + '。请把上面的日志文件发给开发者。');
  process.exit(1);
});

module.exports = { BRIDGE_JS };
