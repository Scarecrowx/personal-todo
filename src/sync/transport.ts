/**
 * 网络传输抽象。
 *
 * 浏览器直连坚果云会被 CORS 拦下，因此三端各走各的通道：
 *  - Electron：经 preload 暴露的 IPC 走主进程 net 请求（无 CORS 限制）
 *  - Android(Capacitor)：CapacitorHttp 原生请求（无 CORS 限制）
 *  - 开发期浏览器：Vite dev server 代理 /dav-proxy
 */

export interface HttpRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  body: string;
  headers: Record<string, string>;
}

export interface HttpTransport {
  name: string;
  request(req: HttpRequest): Promise<HttpResponse>;
}

interface TodoBridge {
  http(req: HttpRequest): Promise<HttpResponse>;
  isElectron: boolean;
  platform: string;
  lanStart(opts: { port: number; pin: string }): Promise<{ ok: boolean; port: number; addresses: string[]; error?: string }>;
  lanStop(): Promise<{ ok: boolean }>;
  lanStatus(): Promise<{ running: boolean; port: number; addresses: string[]; stored: number }>;
  lanPush(ops: unknown[]): Promise<{ ok: boolean; stored: number }>;
  lanPull(since: number): Promise<{ ops: unknown[]; cursor: number }>;
}

declare global {
  interface Window {
    todoBridge?: TodoBridge;
  }
}

export function bridge(): TodoBridge | undefined {
  return typeof window !== 'undefined' ? window.todoBridge : undefined;
}

export function isElectron(): boolean {
  return !!bridge()?.isElectron;
}

export function isAndroid(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

const DAV_HOST = 'https://dav.jianguoyun.com';

/** 开发期把坚果云域名改写到本地代理，绕开 CORS */
function devProxyUrl(url: string): string {
  if (typeof window === 'undefined') return url;
  if (!import.meta.env?.DEV) return url;
  if (url.startsWith(DAV_HOST)) {
    return '/dav-proxy' + url.slice(DAV_HOST.length);
  }
  return url;
}

function headersToObject(h: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  h.forEach((v, k) => {
    out[k.toLowerCase()] = v;
  });
  return out;
}

export const fetchTransport: HttpTransport = {
  name: 'fetch',
  async request(req) {
    const url = devProxyUrl(req.url);
    const res = await fetch(url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      // 让 401/404 也走正常返回，便于给出可读错误
      credentials: 'omit',
    });
    return { status: res.status, body: await res.text(), headers: headersToObject(res.headers) };
  },
};

export const electronTransport: HttpTransport = {
  name: 'electron',
  async request(req) {
    const b = bridge();
    if (!b) throw new Error('Electron 桥接不可用');
    return b.http(req);
  },
};

/** Capacitor 原生 HTTP（存在时优先使用） */
export const capacitorTransport: HttpTransport = {
  name: 'capacitor',
  async request(req) {
    const cap = (globalThis as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
    const plugin = cap?.Plugins?.CapacitorHttp as
      | {
          request(o: {
            url: string;
            method: string;
            headers?: Record<string, string>;
            data?: string;
          }): Promise<{ status: number; data: unknown; headers?: Record<string, string> }>;
        }
      | undefined;
    if (!plugin) throw new Error('CapacitorHttp 不可用');
    const res = await plugin.request({
      url: req.url,
      method: req.method,
      headers: req.headers,
      data: req.body,
    });
    return {
      status: res.status,
      body: typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? ''),
      headers: res.headers || {},
    };
  },
};

export function getTransport(): HttpTransport {
  if (isElectron()) return electronTransport;
  const cap = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return capacitorTransport;
  return fetchTransport;
}

/** UTF-8 安全的 Basic 认证头（坚果云用户名含中文邮箱时必需） */
export function basicAuth(user: string, pass: string): string {
  const raw = `${user}:${pass}`;
  const bytes = new TextEncoder().encode(raw);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return 'Basic ' + btoa(bin);
}
