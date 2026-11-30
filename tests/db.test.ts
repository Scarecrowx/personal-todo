import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DB_VERSION, Db, STORE } from '../src/core/db';

const dbName = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

/** 旧版（v1）库里没有 assets 表，升级后必须自动补建，否则头像功能会在老用户机器上崩 */
test('数据库升级：v1 老库升到 v2 会补建 assets 表且不丢旧数据', async () => {
  const name = dbName('upgrade');

  await new Promise<void>((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => {
      const db = open.result;
      const ops = db.createObjectStore(STORE.ops, { keyPath: 'id' });
      ops.createIndex('entity', ['entityType', 'entityId'], { unique: false });
      ops.createIndex('hlc', 'hlc', { unique: false });
      ops.createIndex('deviceSeq', ['deviceId', 'seq'], { unique: false });
      const ent = db.createObjectStore(STORE.entities, { keyPath: 'key' });
      ent.createIndex('type', 'type', { unique: false });
      const cf = db.createObjectStore(STORE.conflicts, { keyPath: 'id' });
      cf.createIndex('entity', ['entityType', 'entityId'], { unique: false });
      db.createObjectStore(STORE.meta, { keyPath: 'k' });
    };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE.meta, 'readwrite');
      tx.objectStore(STORE.meta).put({ k: 'deviceId', v: 'dev-old' });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    open.onerror = () => reject(open.error);
  });

  const db = await Db.open(name);
  assert.equal(DB_VERSION, 2);
  assert.ok(db.db.objectStoreNames.contains(STORE.assets), '升级后应存在 assets 表');
  assert.ok(db.db.objectStoreNames.contains(STORE.ops), '旧表不能被删掉');

  const meta = await db.get<{ k: string; v: string }>(STORE.meta, 'deviceId');
  assert.equal(meta?.v, 'dev-old', '旧数据要保留');

  // 新表可正常写入图片资源
  await db.put(STORE.assets, { id: 'a1', kind: 'avatar', dataUrl: 'data:image/jpeg;base64,xx', createdAt: 1 });
  const all = await db.getAll<{ id: string }>(STORE.assets);
  assert.equal(all.length, 1);
  db.db.close();
});
