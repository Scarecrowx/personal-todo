/**
 * 本地 WebDAV 模拟服务，仅用于开发期联调 `npm run mockdav`。
 * 支持 PROPFIND / MKCOL / PUT / GET / DELETE + Basic 认证，
 * 行为对齐坚果云的最小可用子集，不用于生产。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

function xmlEscape(s) {
  return String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
}

function createMockDav({ root, user, pass, prefix = '/dav' }) {
  fs.mkdirSync(root, { recursive: true });

  const toFs = (urlPath) => {
    const rel = decodeURIComponent(urlPath.replace(prefix, '') || '/');
    const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
    return path.join(root, safe);
  };

  const authorized = (req) => {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Basic ')) return false;
    const decoded = Buffer.from(h.slice(6), 'base64').toString('utf8');
    return decoded === `${user}:${pass}`;
  };

  const server = http.createServer((req, res) => {
    // 开发期浏览器直连需要 CORS；PROPFIND/MKCOL 属非简单方法，会先发预检
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'authorization,content-type,depth,destination,overwrite');
    res.setHeader('access-control-allow-methods', 'GET,PUT,PROPFIND,MKCOL,DELETE,OPTIONS');
    res.setHeader('access-control-expose-headers', 'content-length,etag');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (!authorized(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="mock"' });
      res.end('unauthorized');
      return;
    }
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const fsPath = toFs(urlPath);

    if (req.method === 'PROPFIND') {
      if (!fs.existsSync(fsPath)) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const depth = req.headers.depth === '0' ? 0 : 1;
      const items = [{ p: fsPath, name: urlPath.endsWith('/') ? urlPath : urlPath + '/' }];
      if (depth === 1 && fs.statSync(fsPath).isDirectory()) {
        for (const name of fs_readdir(fsPath)) {
          items.push({ p: path.join(fsPath, name), name: urlPath.replace(/\/$/, '') + '/' + name });
        }
      }
      const body =
        '<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">\n' +
        items
          .map((it) => {
            const st = fs.statSync(it.p);
            const isDir = st.isDirectory();
            const href = it.name
              .split('/')
              .map((s) => encodeURIComponent(s))
              .join('/');
            return (
              '  <D:response><D:href>' +
              href +
              '</D:href><D:propstat><D:prop>' +
              (isDir ? '<D:resourcetype><D:collection/></D:resourcetype>' : '<D:resourcetype/>') +
              '<D:getcontentlength>' +
              (isDir ? 0 : st.size) +
              '</D:getcontentlength><D:getlastmodified>' +
              st.mtime.toUTCString() +
              '</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>\n'
            );
          })
          .join('') +
        '</D:multistatus>';
      res.writeHead(207, { 'content-type': 'application/xml; charset=utf-8' });
      res.end(body);
      return;
    }

    if (req.method === 'MKCOL') {
      if (fs.existsSync(fsPath)) {
        res.writeHead(405);
        res.end();
        return;
      }
      if (!fs.existsSync(path.dirname(fsPath))) {
        res.writeHead(409);
        res.end();
        return;
      }
      fs.mkdirSync(fsPath);
      res.writeHead(201);
      res.end();
      return;
    }

    if (req.method === 'PUT') {
      if (fs.existsSync(fsPath) && req.headers['if-none-match'] === '*') {
        res.writeHead(412);
        res.end();
        return;
      }
      fs.mkdirSync(path.dirname(fsPath), { recursive: true });
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        fs.writeFileSync(fsPath, body, 'utf8');
        res.writeHead(201);
        res.end();
      });
      return;
    }

    if (req.method === 'GET') {
      if (!fs.existsSync(fsPath)) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      fs.createReadStream(fsPath).pipe(res);
      return;
    }

    if (req.method === 'DELETE') {
      if (fs.existsSync(fsPath)) fs.unlinkSync(fsPath);
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(405);
    res.end();
  });

  return server;
}

function fs_readdir(p) {
  try {
    return fs.readdirSync(p);
  } catch {
    return [];
  }
}

module.exports = { createMockDav };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const arg = (n, d) => {
    const i = argv.indexOf('--' + n);
    return i >= 0 ? argv[i + 1] : d;
  };
  const port = Number(arg('port', 51790));
  const root = path.resolve(arg('root', './.dav-data'));
  const user = arg('user', 'demo@example.com');
  const pass = arg('pass', 'app-password');
  createMockDav({ root, user, pass }).listen(port, '127.0.0.1', () => {
    console.log(`[mockdav] http://127.0.0.1:${port}/dav  账号 ${user} / ${pass}`);
    console.log(`[mockdav] 根目录 ${root}`);
  });
}
