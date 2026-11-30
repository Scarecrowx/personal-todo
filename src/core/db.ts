/**
 * IndexedDB 薄封装（不引第三方库，减少依赖面）。
 * 浏览器、Electron（WebView2）、Android WebView 里都可用，是本地持久化的唯一入口。
 */

export const DB_NAME = 'todo-mvp';
export const DB_VERSION = 2;

export const STORE = {
  ops: 'ops',
  entities: 'entities',
  conflicts: 'conflicts',
  meta: 'meta',
  /** 图片等二进制资源，按版本累积保存，不做覆盖与删除 */
  assets: 'assets',
} as const;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class Db {
  private constructor(public readonly db: IDBDatabase) {}

  static open(name = DB_NAME, version = DB_VERSION): Promise<Db> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(name, version);
      open.onupgradeneeded = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains(STORE.ops)) {
          const ops = db.createObjectStore(STORE.ops, { keyPath: 'id' });
          ops.createIndex('entity', ['entityType', 'entityId'], { unique: false });
          ops.createIndex('hlc', 'hlc', { unique: false });
          ops.createIndex('deviceSeq', ['deviceId', 'seq'], { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE.entities)) {
          const ent = db.createObjectStore(STORE.entities, { keyPath: 'key' });
          ent.createIndex('type', 'type', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE.conflicts)) {
          const cf = db.createObjectStore(STORE.conflicts, { keyPath: 'id' });
          cf.createIndex('entity', ['entityType', 'entityId'], { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE.meta)) {
          db.createObjectStore(STORE.meta, { keyPath: 'k' });
        }
        if (!db.objectStoreNames.contains(STORE.assets)) {
          const as = db.createObjectStore(STORE.assets, { keyPath: 'id' });
          as.createIndex('kind', 'kind', { unique: false });
        }
      };
      open.onsuccess = () => resolve(new Db(open.result));
      open.onerror = () => reject(open.error);
    });
  }

  get<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
    return req(this.db.transaction(store, 'readonly').objectStore(store).get(key) as IDBRequest<T>);
  }

  getAll<T>(store: string): Promise<T[]> {
    return req(this.db.transaction(store, 'readonly').objectStore(store).getAll() as IDBRequest<T[]>);
  }

  getAllByIndex<T>(store: string, index: string, query: IDBValidKey | IDBKeyRange): Promise<T[]> {
    return req(
      this.db.transaction(store, 'readonly').objectStore(store).index(index).getAll(query) as IDBRequest<T[]>,
    );
  }

  put(store: string, value: unknown): Promise<IDBValidKey> {
    return req(this.db.transaction(store, 'readwrite').objectStore(store).put(value as never));
  }

  putAll(store: string, values: unknown[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, 'readwrite');
      const os = tx.objectStore(store);
      values.forEach((v) => os.put(v as never));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  count(store: string): Promise<number> {
    return req(this.db.transaction(store, 'readonly').objectStore(store).count());
  }

  clear(store: string): Promise<void> {
    return req(this.db.transaction(store, 'readwrite').objectStore(store).clear()).then(() => undefined);
  }
}
