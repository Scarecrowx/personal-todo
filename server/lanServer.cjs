/**
 * 局域网同步服务（电脑端运行）。
 *
 * 设计要点：
 *  - 只用一个追加文件 ops.ndjson，写入即追加，从不重写、从不删除；
 *  - 以「行号」作为游标，手机记住自己拿到第几行，下次从下一行继续；
 *  - 6 位配对码鉴权，避免同一 Wi-Fi 下别人误连；
 *  - 同一份实现被 Electron 主进程与 `npm run lan` 调试服务共用。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

function ipv4Addresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

function createLanServer(options) {
  const dir = options.dir;
  const port = options.port || 51789;
  const pin = String(options.pin || '');
  const deviceId = options.deviceId || 'host';
  const storeFile = path.join(dir, 'ops.ndjson');

  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(storeFile)) fs.writeFileSync(storeFile, '', 'utf8');

  /** 内存索引：全部操作 + 已见 ID，防止同一操作被重复追加 */
  let ops = [];
  const seen = new Set();
  const raw = fs.readFileSync(storeFile, 'utf8');
  for (const line of raw.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try {
      const op = JSON.parse(s);
      if (op && op.id && !seen.has(op.id)) {
        seen.add(op.id);
        ops.push(op);
      }
    } catch {
      /* 单行损坏跳过 */
    }
  }

  function appendOps(list) {
    const accepted = [];
    const buf = [];
    for (const op of list || []) {
      if (!op || !op.id || seen.has(op.id)) continue;
      seen.add(op.id);
      ops.push(op);
      accepted.push(op);
      buf.push(JSON.stringify(op));
    }
    if (buf.length) fs.appendFileSync(storeFile, buf.join('\n') + '\n', 'utf8');
    return accepted.length;
  }

  function json(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type,x-todo-pin',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'content-length': Buffer.byteLength(text),
    });
    res.end(text);
  }

  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type,x-todo-pin',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-max-age': '86400',
      });
      res.end();
      return;
    }

    const given = req.headers['x-todo-pin'];
    if (pin && given !== pin) {
      json(res, 401, { error: 'PIN_REQUIRED', message: '配对码不正确' });
      return;
    }

    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/health') {
      json(res, 200, { app: 'todo-mvp', deviceId, stored: ops.length, cursor: ops.length });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/ops') {
      const since = Math.max(0, Number(url.searchParams.get('since') || 0));
      json(res, 200, { ops: ops.slice(since), cursor: ops.length });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/ops') {
      let body = '';
      req.on('data', (c) => {
        body += c;
        if (body.length > 8 * 1024 * 1024) req.destroy();
      });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const accepted = appendOps(parsed.ops);
          json(res, 200, { ok: true, accepted, cursor: ops.length });
        } catch (e) {
          json(res, 400, { error: 'BAD_JSON', message: String(e && e.message) });
        }
      });
      return;
    }

    json(res, 404, { error: 'NOT_FOUND' });
  });

  let listening = false;
  let boundPort = port;

  return {
    async start() {
      if (listening) return { ok: true, port: boundPort, addresses: ipv4Addresses() };
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '0.0.0.0', () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
      const addr = server.address();
      boundPort = typeof addr === 'object' && addr ? addr.port : port;
      listening = true;
      return { ok: true, port: boundPort, addresses: ipv4Addresses() };
    },
    async stop() {
      if (!listening) return { ok: true };
      await new Promise((resolve) => server.close(() => resolve()));
      listening = false;
      return { ok: true };
    },
    status() {
      return { running: listening, port: boundPort, addresses: ipv4Addresses(), stored: ops.length };
    },
    append: appendOps,
    getOps: (since) => ({ ops: ops.slice(Math.max(0, since || 0)), cursor: ops.length }),
  };
}

module.exports = { createLanServer, ipv4Addresses };

// 独立运行：npm run lan
if (require.main === module) {
  const argv = process.argv.slice(2);
  const arg = (name, def) => {
    const i = argv.indexOf('--' + name);
    return i >= 0 ? argv[i + 1] : def;
  };
  const port = Number(arg('port', 51789));
  const dir = path.resolve(arg('dir', './.lan-data'));
  const pin = arg('pin', '123456');
  const srv = createLanServer({ dir, port, pin });
  srv.start().then((r) => {
    console.log(`[lan] 服务已启动  http://${r.addresses[0] || '127.0.0.1'}:${r.port}  配对码 ${pin}`);
    console.log(`[lan] 数据文件  ${path.join(dir, 'ops.ndjson')}`);
  });
}
