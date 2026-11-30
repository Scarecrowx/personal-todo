/**
 * 坚果云 WebDAV 客户端（只实现 MVP 需要的 4 个方法）。
 *
 * 目录约定：
 *   <base>/ops/<deviceId>/000001.ndjson   每段 200 条，写一次就再不修改
 *
 * 为什么分段而不写单个大文件：单文件同步必须「读-改-写」，
 * 一旦两台设备同时写就会互相覆盖、丢操作。分段后每台设备只写自己的段，
 * 文件内容不可变，天然满足「不允许直接覆盖」的要求。
 */

import { HttpResponse, HttpTransport } from './transport';

export interface DavEntry {
  href: string;
  name: string;
  isDir: boolean;
  size: number;
  lastModified: string;
}

export interface DavConfig {
  url: string;
  username: string;
  password: string;
  path: string;
}

export class WebDavError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'WebDavError';
  }
}

function encodePath(p: string): string {
  return p
    .split('/')
    .map((seg) => (seg ? encodeURIComponent(seg) : ''))
    .join('/');
}

function trimSlash(p: string): string {
  return p.replace(/\/+$/, '');
}

/** 容忍命名空间前缀的极简 multistatus 解析（避免依赖 DOMParser，Node 里也能测） */
export function parseMultiStatus(xml: string): DavEntry[] {
  const entries: DavEntry[] = [];
  const blocks = xml.split(/<(?:\w+:)?response[\s>]/i).slice(1);
  for (const block of blocks) {
    const hrefMatch = block.match(/<(?:\w+:)?href[^>]*>([\s\S]*?)<\/(?:\w+:)?href>/i);
    if (!hrefMatch) continue;
    const href = decodeURIComponent(hrefMatch[1].trim());
    const isDir = /<(?:\w+:)?collection\s*\/?>/i.test(block);
    const sizeMatch = block.match(/<(?:\w+:)?getcontentlength[^>]*>(\d+)</i);
    const modMatch = block.match(/<(?:\w+:)?getlastmodified[^>]*>([^<]*)</i);
    const clean = trimSlash(href);
    const name = clean.split('/').filter(Boolean).pop() || '';
    entries.push({
      href: clean,
      name,
      isDir,
      size: sizeMatch ? Number(sizeMatch[1]) : 0,
      lastModified: modMatch ? modMatch[1] : '',
    });
  }
  return entries;
}

export class WebDavClient {
  private transport: HttpTransport;
  private cfg: DavConfig;
  private auth: string;

  constructor(cfg: DavConfig, transport: HttpTransport, authHeader: string) {
    this.cfg = { ...cfg, url: trimSlash(cfg.url), path: '/' + trimSlash(cfg.path || '').replace(/^\/+/, '') };
    this.transport = transport;
    this.auth = authHeader;
  }

  get base(): string {
    return this.cfg.url + (this.cfg.path === '/' ? '' : encodePath(this.cfg.path));
  }

  abs(path: string): string {
    return this.base + encodePath(path.startsWith('/') ? path : '/' + path);
  }

  private async send(method: string, path: string, body?: string, extra?: Record<string, string>): Promise<HttpResponse> {
    const headers: Record<string, string> = {
      Authorization: this.auth,
      ...(extra || {}),
    };
    const res = await this.transport.request({ method, url: this.abs(path), headers, body });
    return res;
  }

  /**
   * 连接测试：先看配置路径是否可访问；若路径还不存在（新账号很常见），
   * 退一步检查服务器根是否可达，可达就返回 needsInit，让首次同步去创建。
   */
  async test(): Promise<{ needsInit: boolean }> {
    const res = await this.send('PROPFIND', '/', undefined, { Depth: '0' });
    if (res.status === 401) throw new WebDavError(401, '账号或应用密码不正确');
    if (res.status === 403) throw new WebDavError(403, '无权限访问该路径');
    if (res.status === 404) {
      const root = await this.transport.request({
        method: 'PROPFIND',
        url: this.cfg.url + '/',
        headers: { Authorization: this.auth, Depth: '0' },
      });
      if (root.status >= 400) {
        throw new WebDavError(root.status, `服务器地址不可用（HTTP ${root.status}），请检查网址`);
      }
      return { needsInit: true };
    }
    if (res.status >= 400) throw new WebDavError(res.status, `WebDAV 返回 ${res.status}`);
    return { needsInit: false };
  }

  async list(path: string): Promise<DavEntry[]> {
    const res = await this.send('PROPFIND', path, undefined, { Depth: '1' });
    if (res.status === 404) return [];
    if (res.status >= 400) throw new WebDavError(res.status, `列目录失败（${path}）：${res.status}`);
    return parseMultiStatus(res.body);
  }

  /** 逐级创建目录；会先把配置的根路径建出来，避免子目录 409 */
  async ensureDir(path: string): Promise<void> {
    const segs = [...this.cfg.path.split('/').filter(Boolean), ...path.split('/').filter(Boolean)];
    let rel = '';
    for (const seg of segs) {
      rel += '/' + seg;
      const url = this.cfg.url + encodePath(rel);
      const res = await this.transport.request({
        method: 'MKCOL',
        url,
        headers: { Authorization: this.auth },
      });
      // 201 创建成功；405 已存在
      if (res.status === 201 || res.status === 405 || res.status === 200) continue;
      if (res.status === 401) throw new WebDavError(401, '账号或应用密码不正确');
      if (res.status === 403) throw new WebDavError(403, '无权限在该路径创建目录');
      throw new WebDavError(res.status, `创建目录失败（${rel}）：${res.status}`);
    }
  }

  async put(path: string, body: string, contentType = 'application/x-ndjson; charset=utf-8'): Promise<void> {
    const res = await this.send('PUT', path, body, { 'Content-Type': contentType });
    if (res.status >= 400) throw new WebDavError(res.status, `上传失败（${path}）：${res.status}`);
  }

  async get(path: string): Promise<string> {
    const res = await this.send('GET', path);
    if (res.status === 404) throw new WebDavError(404, `文件不存在：${path}`);
    if (res.status >= 400) throw new WebDavError(res.status, `下载失败（${path}）：${res.status}`);
    return res.body;
  }

  async exists(path: string): Promise<boolean> {
    const res = await this.send('PROPFIND', path, undefined, { Depth: '0' });
    return res.status < 400;
  }
}
