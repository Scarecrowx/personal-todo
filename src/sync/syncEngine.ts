/**
 * 同步编排：坚果云（云端备份/多设备）与局域网（同网段直连）。
 *
 * 两条通道共用同一套操作日志与合并引擎，差别只在「怎么搬字节」。
 * 统一原则：先拉后推、只发未发过的、失败不破坏本地数据。
 */

import { TodoStore } from '../core/store';
import { ChangeOp } from '../core/types';
import { basicAuth, bridge, getTransport, HttpTransport } from './transport';
import { WebDavClient, WebDavError } from './webdav';

export interface SyncResult {
  pushed: number;
  pulled: number;
  conflicts: number;
  message: string;
}

const SEG_SIZE = 200;
const pad = (n: number) => String(n).padStart(6, '0');

function parseNdjson(text: string): ChangeOp[] {
  const out: ChangeOp[] = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try {
      const op = JSON.parse(s) as ChangeOp;
      if (op && op.id && op.entityType && op.entityId) out.push(op);
    } catch {
      // 单行损坏不影响其余操作；损坏行会被跳过并在日志里体现为数量差
    }
  }
  return out;
}

export function friendlyError(err: unknown): string {
  if (err instanceof WebDavError) {
    if (err.status === 401) return '坚果云认证失败：请检查邮箱与应用密码（非登录密码）';
    if (err.status === 403) return '坚果云拒绝访问：请确认应用密码权限';
    if (err.status === 404) return '云端路径不存在，请检查同步路径设置';
    if (err.status === 507) return '坚果云空间不足，上传被拒绝';
    return err.message;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/Failed to fetch|NetworkError|ERR_NETWORK|Load failed/i.test(msg)) {
    return '网络不可用：请检查网络连接后重试';
  }
  if (/timeout|Timeout/i.test(msg)) return '请求超时：坚果云响应较慢，请稍后重试';
  return msg;
}

/** 坚果云同步：先拉取其他设备的增量，再上传本设备的新操作 */
export async function syncViaWebDav(store: TodoStore, opts?: { transport?: HttpTransport }): Promise<SyncResult> {
  const cfg = store.state.settings.webdav;
  if (!cfg.username || !cfg.password) throw new Error('请先填写坚果云账号与应用密码');

  const transport = opts?.transport || getTransport();
  const client = new WebDavClient(cfg, transport, basicAuth(cfg.username, cfg.password));

  store.setSync({ phase: 'syncing', message: '正在连接坚果云…' });

  await client.test();
  await client.ensureDir('/ops');
  await client.ensureDir(`/ops/${store.state.deviceId}`);

  // ---- 1. 拉取：列出所有设备目录下的段文件，跳过已处理过的 ----
  let pulled = 0;
  let conflicts = 0;
  const seenKey = 'davSeenFiles';
  const seen = new Set<string>(JSON.parse((await store.getString(seenKey)) || '[]'));

  const deviceDirs = (await client.list('/ops')).filter((e) => e.isDir && !/^\/?ops\/?$/.test(e.name));
  for (const dir of deviceDirs) {
    const dirPath = dir.href.replace(/^.*\/ops\//, '/ops/');
    const files = (await client.list(dirPath)).filter((e) => !e.isDir && e.name.endsWith('.ndjson'));
    for (const f of files) {
      const filePath = `${dirPath.replace(/\/$/, '')}/${f.name}`;
      if (seen.has(filePath)) continue;
      store.setSync({ phase: 'syncing', message: `正在拉取 ${f.name}…` });
      const text = await client.get(filePath);
      const ops = parseNdjson(text);
      const r = await store.applyRemote(ops, 'webdav');
      pulled += r.applied;
      conflicts += r.conflicts;
      seen.add(filePath);
    }
  }
  await store.setString(seenKey, JSON.stringify([...seen].slice(-1000)));

  // ---- 2. 推送：只写自己的新段，绝不改写已存在的段 ----
  const uploaded = await store.getCursor('davUploadedSeq');
  const pending = await store.localOpsAfter(uploaded);
  let pushed = 0;
  if (pending.length) {
    const existing = (await client.list(`/ops/${store.state.deviceId}`)).filter((e) => e.name.endsWith('.ndjson'));
    let seg = existing.reduce((max, e) => {
      const n = Number(e.name.replace('.ndjson', ''));
      return Number.isFinite(n) ? Math.max(max, n) : max;
    }, 0);

    for (let i = 0; i < pending.length; i += SEG_SIZE) {
      const chunk = pending.slice(i, i + SEG_SIZE);
      seg += 1;
      const path = `/ops/${store.state.deviceId}/${pad(seg)}.ndjson`;
      store.setSync({ phase: 'syncing', message: `正在上传第 ${seg} 段（${chunk.length} 条）…` });
      await client.put(path, chunk.map((o) => JSON.stringify(o)).join('\n') + '\n');
      pushed += chunk.length;
      await store.setCursor('davUploadedSeq', chunk[chunk.length - 1].seq);
    }
  }

  const at = Date.now();
  store.setSync({
    phase: 'ok',
    message: `同步完成：上传 ${pushed} 条，下载 ${pulled} 条`,
    lastSyncAt: at,
    lastPushed: pushed,
    lastPulled: pulled,
  });
  store.pushLog({
    at,
    channel: 'webdav',
    direction: 'both',
    ok: true,
    pushed,
    pulled,
    message: conflicts ? `完成，产生 ${conflicts} 条冲突待处理` : '完成',
  });

  return { pushed, pulled, conflicts, message: '同步完成' };
}

/** 坚果云连接测试（只验证账号与路径，不传输数据） */
export async function testWebDav(store: TodoStore): Promise<string> {
  const cfg = store.state.settings.webdav;
  const client = new WebDavClient(cfg, getTransport(), basicAuth(cfg.username, cfg.password));
  await client.test();
  await client.ensureDir('/ops');
  return '连接成功，目录可用';
}

// ---------------- 局域网 ----------------

export interface LanImage {
  running: boolean;
  port: number;
  addresses: string[];
  stored: number;
}

export function lanBridgeAvailable(): boolean {
  return !!bridge();
}

export async function startLanHost(port: number, pin: string): Promise<LanImage> {
  const b = bridge();
  if (!b) throw new Error('当前环境不支持作为主机（请使用 Windows 桌面版）');
  const res = await b.lanStart({ port, pin });
  if (!res.ok) throw new Error(res.error || '启动失败');
  const st = await b.lanStatus();
  return { running: st.running, port: st.port, addresses: st.addresses, stored: st.stored };
}

export async function stopLanHost(): Promise<void> {
  const b = bridge();
  if (!b) return;
  await b.lanStop();
}

export async function lanHostStatus(): Promise<LanImage | null> {
  const b = bridge();
  if (!b) return null;
  try {
    const st = await b.lanStatus();
    return { running: st.running, port: st.port, addresses: st.addresses, stored: st.stored };
  } catch {
    // 主进程未注册服务（例如刚启动或版本不匹配）时不应把异常抛到界面
    return null;
  }
}

/** 作为主机：与手机之间通过主进程的文件缓冲交换操作 */
export async function lanSyncAsHost(store: TodoStore): Promise<SyncResult> {
  const b = bridge();
  if (!b) throw new Error('当前环境不支持主机模式');

  // 拉：手机推给主机的操作
  let cursor = await store.getCursor('lanHostCursor');
  const res = (await b.lanPull(cursor)) as { ops: ChangeOp[]; cursor: number };
  const pulled = await store.applyRemote(res.ops || [], 'lan');
  await store.setCursor('lanHostCursor', res.cursor);

  // 推：本机新操作写入主机缓冲，供手机拉取
  const pushedSeq = await store.getCursor('lanPushedSeq');
  const pending = await store.localOpsAfter(pushedSeq);
  if (pending.length) {
    await b.lanPush(pending as unknown[]);
    await store.setCursor('lanPushedSeq', pending[pending.length - 1].seq);
  }

  const at = Date.now();
  store.setSync({
    phase: 'ok',
    message: `局域网同步完成：收到 ${pulled.applied} 条，发出 ${pending.length} 条`,
    lastSyncAt: at,
    lastPushed: pending.length,
    lastPulled: pulled.applied,
  });
  store.pushLog({
    at,
    channel: 'lan',
    direction: 'both',
    ok: true,
    pushed: pending.length,
    pulled: pulled.applied,
    message: '主机模式',
  });
  return { pushed: pending.length, pulled: pulled.applied, conflicts: pulled.conflicts, message: '局域网同步完成' };
}

function normalizePeerUrl(input: string, port: number): string {
  let url = input.trim();
  if (!url) throw new Error('请输入电脑端显示的 IP 地址');
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  const u = new URL(url);
  if (!u.port) u.port = String(port || 51789);
  return u.origin;
}

/** 作为客户端（手机）：从电脑端拉取并推送 */
export async function lanSyncAsPeer(
  store: TodoStore,
  peerUrl: string,
  pin: string,
  port = 51789,
): Promise<SyncResult> {
  const base = normalizePeerUrl(peerUrl, port);
  const headers: Record<string, string> = { 'x-todo-pin': pin, 'content-type': 'application/json' };
  const transport = getTransport();

  store.setSync({ phase: 'syncing', message: '正在连接电脑端…' });

  const health = await transport.request({ method: 'GET', url: `${base}/health`, headers });
  if (health.status === 401) throw new Error('配对码不正确，请核对电脑端显示的 6 位数字');
  if (health.status >= 400) throw new Error(`无法连接电脑端（HTTP ${health.status}）`);

  let cursor = await store.getCursor('lanPeerCursor');
  const pull = await transport.request({ method: 'GET', url: `${base}/ops?since=${cursor}`, headers });
  if (pull.status >= 400) throw new Error(`拉取失败（HTTP ${pull.status}）`);
  const pulledJson = JSON.parse(pull.body) as { ops: ChangeOp[]; cursor: number };
  const pulled = await store.applyRemote(pulledJson.ops || [], 'lan');
  await store.setCursor('lanPeerCursor', pulledJson.cursor ?? cursor);

  const pushedSeq = await store.getCursor('lanPeerPushedSeq');
  const pending = await store.localOpsAfter(pushedSeq);
  if (pending.length) {
    const push = await transport.request({
      method: 'POST',
      url: `${base}/ops`,
      headers,
      body: JSON.stringify({ ops: pending }),
    });
    if (push.status >= 400) throw new Error(`推送失败（HTTP ${push.status}）`);
    await store.setCursor('lanPeerPushedSeq', pending[pending.length - 1].seq);
  }

  const at = Date.now();
  store.setSync({
    phase: 'ok',
    message: `局域网同步完成：收到 ${pulled.applied} 条，发出 ${pending.length} 条`,
    lastSyncAt: at,
    lastPushed: pending.length,
    lastPulled: pulled.applied,
  });
  store.pushLog({
    at,
    channel: 'lan',
    direction: 'both',
    ok: true,
    pushed: pending.length,
    pulled: pulled.applied,
    message: `连接 ${base}`,
  });
  return { pushed: pending.length, pulled: pulled.applied, conflicts: pulled.conflicts, message: '局域网同步完成' };
}
