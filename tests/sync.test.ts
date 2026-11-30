import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMockDav } from '../server/mockWebdav.cjs';
import { createLanServer } from '../server/lanServer.cjs';
import { WebDavClient, parseMultiStatus } from '../src/sync/webdav';
import { basicAuth, fetchTransport } from '../src/sync/transport';
import { applyOp } from '../src/core/merge';
import type { ChangeOp, Entity } from '../src/core/types';

const USER = 'demo@example.com';
const PASS = 'app-password';

function listen(server: import('node:http').Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : 0);
    });
  });
}

function makeOp(id: string, hlc: string, deviceId: string, title: string): ChangeOp {
  return {
    id,
    hlc,
    deviceId,
    seq: 1,
    entityType: 'task',
    entityId: 'task-1',
    op: 'create',
    patch: { title, listId: 'L1' },
    baseRev: 0,
    at: Date.now(),
    source: 'local',
  } as ChangeOp;
}

test('multistatus 解析：能识别目录与文件', () => {
  const xml = `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">
    <D:response><D:href>/dav/ToDo/</D:href><D:propstat><D:prop>
      <D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
    <D:response><D:href>/dav/ToDo/a.ndjson</D:href><D:propstat><D:prop>
      <D:resourcetype/><D:getcontentlength>42</D:getcontentlength></D:prop>
      <D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>
  </D:multistatus>`;
  const entries = parseMultiStatus(xml);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].isDir, true);
  assert.equal(entries[1].name, 'a.ndjson');
  assert.equal(entries[1].size, 42);
});

test('WebDAV：建目录、上传分段、列出、读回，且不覆盖已有文件', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dav-'));
  const server = createMockDav({ root, user: USER, pass: PASS });
  const port = await listen(server);
  const cfg = { url: `http://127.0.0.1:${port}/dav`, username: USER, password: PASS, path: '/ToDo' };
  const client = new WebDavClient(cfg, fetchTransport, basicAuth(USER, PASS));

  const probe = await client.test();
  assert.equal(probe.needsInit, true, '新账号路径不存在时应返回待初始化');
  await client.ensureDir('/ops');
  await client.ensureDir('/ops/devA');

  const ops = [makeOp('op1', '0000000000001-000000', 'devA', '第一条'), makeOp('op2', '0000000000002-000000', 'devA', '第二条')];
  await client.put('/ops/devA/000001.ndjson', ops.map((o) => JSON.stringify(o)).join('\n') + '\n');

  const dirs = await client.list('/ops');
  assert.ok(dirs.some((d) => d.isDir && d.name === 'devA'));

  const files = await client.list('/ops/devA');
  assert.equal(files.filter((f) => f.name.endsWith('.ndjson')).length, 1);

  const text = await client.get('/ops/devA/000001.ndjson');
  const back = text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as ChangeOp);
  assert.equal(back.length, 2);
  assert.equal(back[1].patch.title, '第二条');

  // 第二段是新增文件，第一段内容原样不动
  await client.put('/ops/devA/000002.ndjson', JSON.stringify(makeOp('op3', '0000000000003-000000', 'devA', '第三条')));
  const text1 = await client.get('/ops/devA/000001.ndjson');
  assert.equal(text1, ops.map((o) => JSON.stringify(o)).join('\n') + '\n');

  server.close();
});

test('WebDAV 错误：401 会被识别为认证失败', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dav-'));
  const server = createMockDav({ root, user: USER, pass: PASS });
  const port = await listen(server);
  const client = new WebDavClient(
    { url: `http://127.0.0.1:${port}/dav`, username: USER, password: 'wrong', path: '/ToDo' },
    fetchTransport,
    basicAuth(USER, 'wrong'),
  );
  await assert.rejects(() => client.test(), /账号或应用密码/);
  server.close();
});

test('跨设备收敛：B 拉取 A 的操作后状态一致', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dav-'));
  const server = createMockDav({ root, user: USER, pass: PASS });
  const port = await listen(server);
  const cfg = { url: `http://127.0.0.1:${port}/dav`, username: USER, password: PASS, path: '/ToDo' };
  const auth = basicAuth(USER, PASS);
  const a = new WebDavClient(cfg, fetchTransport, auth);
  const b = new WebDavClient(cfg, fetchTransport, auth);

  await a.ensureDir('/ops/devA');
  const ops = [makeOp('x1', '0000000000010-000000', 'devA', '来自 A 的任务')];
  await a.put('/ops/devA/000001.ndjson', JSON.stringify(ops[0]));

  const files = await b.list('/ops/devA');
  let state: Entity | null = null;
  for (const f of files.filter((x) => x.name.endsWith('.ndjson'))) {
    const text = await b.get(`/ops/devA/${f.name}`);
    for (const line of text.split('\n').filter(Boolean)) {
      state = applyOp(state, JSON.parse(line) as ChangeOp).entity;
    }
  }
  assert.equal((state as unknown as { title: string }).title, '来自 A 的任务');
  server.close();
});

test('局域网服务：配对码校验、推送、按游标拉取', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-'));
  const srv = createLanServer({ dir, port: 0, pin: '246810', deviceId: 'host-1' });
  const info = await srv.start();
  const base = `http://127.0.0.1:${info.port}`;

  const unauth = await fetch(`${base}/health`);
  assert.equal(unauth.status, 401);

  const health = await fetch(`${base}/health`, { headers: { 'x-todo-pin': '246810' } });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).stored, 0);

  const ops = [makeOp('p1', '0000000000100-000000', 'phone', '手机任务')];
  const push = await fetch(`${base}/ops`, {
    method: 'POST',
    headers: { 'x-todo-pin': '246810', 'content-type': 'application/json' },
    body: JSON.stringify({ ops }),
  });
  assert.equal(push.status, 200);
  assert.equal((await push.json()).accepted, 1);

  // 重复推送同一条：幂等
  const again = await fetch(`${base}/ops`, {
    method: 'POST',
    headers: { 'x-todo-pin': '246810', 'content-type': 'application/json' },
    body: JSON.stringify({ ops }),
  });
  assert.equal((await again.json()).accepted, 0);

  const pull = await fetch(`${base}/ops?since=0`, { headers: { 'x-todo-pin': '246810' } });
  const data = await pull.json();
  assert.equal(data.ops.length, 1);
  assert.equal(data.cursor, 1);

  const pullSince = await fetch(`${base}/ops?since=1`, { headers: { 'x-todo-pin': '246810' } });
  assert.equal((await pullSince.json()).ops.length, 0);

  await srv.stop();
});
