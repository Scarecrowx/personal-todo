/**
 * 应用状态仓库。
 *
 * 三条硬规则：
 *  1. 业务数据（任务/清单/分组）只通过 ChangeOp 变更，界面永远不直接写实体；
 *  2. 实体表只是操作日志的物化投影，启动时用全量日志重建，保证与日志不漂移；
 *  3. 删除是软删除（recycle bin），物理清空不做，历史永远可查。
 */

import { ImageAsset, processAvatar } from './assets';
import { buildBackup, parseBackup, tasksToCsv } from './backup';
import { Db, STORE } from './db';
import { HybridClock, cmpHlc, newDeviceId, newId } from './ids';
import { applyOp } from './merge';
import {
  ChangeOp,
  ConflictRecord,
  Entity,
  EntityType,
  Group,
  Json,
  OpType,
  SyncLogEntry,
  Task,
  TaskList,
  entityKey,
} from './types';

export type SyncPhase = 'idle' | 'syncing' | 'ok' | 'error' | 'offline';

export interface SyncState {
  phase: SyncPhase;
  message: string;
  lastSyncAt: number | null;
  lastPushed: number;
  lastPulled: number;
}

export interface Settings {
  webdav: {
    enabled: boolean;
    url: string;
    username: string;
    password: string;
    path: string;
  };
  lan: {
    hostEnabled: boolean;
    port: number;
    pin: string;
    peerUrl: string;
  };
  /** 个人资料：仅本机有效，不参与同步（头像原图体积大，且是设备级偏好） */
  profile: {
    name: string;
    avatarId: string | null;
    avatarAt: number | null;
    avatarOrigin: string;
    avatarSize: string;
  };
}

export interface AvatarState {
  current: ImageAsset | null;
  /** 换过的旧头像都保留，可随时切回 */
  history: ImageAsset[];
}

export interface AppState {
  ready: boolean;
  deviceId: string;
  tasks: Task[];
  lists: TaskList[];
  groups: Group[];
  conflicts: ConflictRecord[];
  logs: SyncLogEntry[];
  sync: SyncState;
  settings: Settings;
  avatar: AvatarState;
  error: string | null;
  revision: number;
}

type Listener = () => void;

const DEFAULT_SETTINGS: Settings = {
  webdav: {
    enabled: false,
    url: 'https://dav.jianguoyun.com/dav',
    username: '',
    password: '',
    path: '/ToDo',
  },
  lan: { hostEnabled: false, port: 51789, pin: '', peerUrl: '' },
  profile: { name: '我', avatarId: null, avatarAt: null, avatarOrigin: '', avatarSize: '' },
};

export class TodoStore {
  state: AppState;
  private listeners = new Set<Listener>();
  private db!: Db;
  private clock!: HybridClock;
  private seq = 0;
  private seen = new Set<string>();
  private localOpsQueue: ChangeOp[] = [];
  private localOpsListeners = new Set<(ops: ChangeOp[]) => void>();
  private initPromise: Promise<void> | null = null;

  constructor() {
    this.state = {
      ready: false,
      deviceId: '',
      tasks: [],
      lists: [],
      groups: [],
      conflicts: [],
      logs: [],
      sync: { phase: 'idle', message: '尚未同步', lastSyncAt: null, lastPushed: 0, lastPulled: 0 },
      settings: DEFAULT_SETTINGS,
      avatar: { current: null, history: [] },
      error: null,
      revision: 0,
    };
  }

  // ---------- 订阅 ----------
  subscribe = (cb: Listener): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  getVersion = (): number => this.state.revision;

  private emit(patch: Partial<AppState> = {}) {
    this.state = { ...this.state, ...patch, revision: this.state.revision + 1 };
    this.listeners.forEach((l) => l());
  }

  onLocalOps(cb: (ops: ChangeOp[]) => void): () => void {
    this.localOpsListeners.add(cb);
    return () => this.localOpsListeners.delete(cb);
  }

  // ---------- 初始化 ----------
  /**
   * 初始化入口。React 严格模式下 effect 会执行两次，
   * 这里用同一个 Promise 兜住，避免重复建库与重复写入初始数据。
   */
  init(dbName?: string, opts: { seed?: boolean } = {}): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.doInit(dbName, opts).catch((e) => {
        this.initPromise = null;
        throw e;
      });
    }
    return this.initPromise;
  }

  private async doInit(dbName?: string, opts: { seed?: boolean } = {}) {
    this.db = await Db.open(dbName || 'todo-mvp');

    let deviceId = (await this.meta<string>('deviceId')) || '';
    if (!deviceId) {
      deviceId = newDeviceId();
      await this.setMeta('deviceId', deviceId);
    }
    const hlc = (await this.meta<string>('hlc')) || '';
    this.clock = new HybridClock(hlc || undefined);
    this.seq = (await this.meta<number>('localSeq')) || 0;

    const settings = (await this.meta<Settings>('settings')) || DEFAULT_SETTINGS;
    this.state.deviceId = deviceId;
    // 逐段合并：老版本的 settings 里没有 profile 字段，不能只做顶层浅拷贝
    this.state.settings = {
      webdav: { ...DEFAULT_SETTINGS.webdav, ...(settings.webdav || {}) },
      lan: { ...DEFAULT_SETTINGS.lan, ...(settings.lan || {}) },
      profile: { ...DEFAULT_SETTINGS.profile, ...(settings.profile || {}) },
    };

    await this.loadAvatars();
    await this.rebuild();

    if (this.state.lists.length === 0 && opts.seed !== false) {
      await this.seed();
    }
    this.emit({ ready: true });
  }

  /** 用全量操作日志重建实体投影：日志是唯一事实来源 */
  private async rebuild() {
    const ops = await this.db.getAll<ChangeOp>(STORE.ops);
    ops.sort((a, b) => {
      const c = cmpHlc(a.hlc, b.hlc);
      if (c !== 0) return c;
      if (a.deviceId !== b.deviceId) return a.deviceId < b.deviceId ? -1 : 1;
      return a.seq - b.seq;
    });

    const map = new Map<string, Entity>();
    const conflicts = new Map<string, ConflictRecord>();
    this.seen.clear();

    for (const op of ops) {
      this.seen.add(op.id);
      const key = entityKey(op.entityType, op.entityId);
      const prev = map.get(key) || null;
      const out = applyOp(prev, op);
      map.set(key, out.entity);
      out.conflicts.forEach((c) => {
        if (!conflicts.has(c.id)) conflicts.set(c.id, c);
      });
      this.clock.observe(op.hlc);
    }

    // 已处理过的冲突（用户可能已标记解决）以库里为准
    const stored = await this.db.getAll<ConflictRecord>(STORE.conflicts);
    stored.forEach((c) => conflicts.set(c.id, c));

    const all = [...map.values()];
    const tasks = all.filter((e): e is Task => e.type === 'task');
    const lists = all.filter((e): e is TaskList => e.type === 'list');
    const groups = all.filter((e): e is Group => e.type === 'group');

    await this.db.putAll(STORE.entities, all);
    await this.db.putAll(STORE.conflicts, [...conflicts.values()]);

    this.state.tasks = tasks;
    this.state.lists = lists;
    this.state.groups = groups;
    this.state.conflicts = [...conflicts.values()].filter((c) => !c.resolved);
  }

  private async seed() {
    const work = await this.createGroup('工作');
    const life = await this.createGroup('生活');
    await this.createList('任务', '#0f6cbd', null);
    await this.createList('项目跟进', '#8764b8', work);
    await this.createList('家务采购', '#0f7b6c', life);
    await this.setMeta('inboxListId', this.state.lists[0]?.id || '');
  }

  // ---------- meta ----------
  private async meta<T>(k: string): Promise<T | undefined> {
    const row = await this.db.get<{ k: string; v: T }>(STORE.meta, k);
    return row?.v;
  }
  private setMeta(k: string, v: unknown) {
    return this.db.put(STORE.meta, { k, v });
  }

  async updateSettings(patch: {
    webdav?: Partial<Settings['webdav']>;
    lan?: Partial<Settings['lan']>;
    profile?: Partial<Settings['profile']>;
  }) {
    const next: Settings = {
      webdav: { ...this.state.settings.webdav, ...(patch.webdav || {}) },
      lan: { ...this.state.settings.lan, ...(patch.lan || {}) },
      profile: { ...this.state.settings.profile, ...(patch.profile || {}) },
    };
    await this.setMeta('settings', next);
    this.emit({ settings: next });
  }

  // ---------- 头像 ----------
  private async loadAvatars() {
    const all = await this.db.getAll<ImageAsset>(STORE.assets);
    const avatars = all
      .filter((a) => a.kind === 'avatar')
      .sort((a, b) => b.createdAt - a.createdAt);
    const id = this.state.settings.profile.avatarId;
    this.state.avatar = {
      current: avatars.find((a) => a.id === id) || null,
      history: avatars.slice(0, 8),
    };
  }

  /**
   * 设置头像：校验 → 裁方缩放到 648 → 作为新资源写入（旧头像不删除）。
   * 失败时抛出的错误文案可直接展示。
   */
  async setAvatarFromFile(file: File): Promise<ImageAsset> {
    const pick = await processAvatar(file);
    const asset: ImageAsset = {
      id: newId(),
      kind: 'avatar',
      dataUrl: pick.dataUrl,
      width: pick.width,
      height: pick.height,
      bytes: pick.bytes,
      mime: 'image/jpeg',
      createdAt: Date.now(),
      originName: pick.originName,
      originWidth: pick.originWidth,
      originHeight: pick.originHeight,
    };
    await this.db.put(STORE.assets, asset);
    await this.updateSettings({
      profile: {
        avatarId: asset.id,
        avatarAt: asset.createdAt,
        avatarOrigin: pick.originName,
        avatarSize: `${pick.width}×${pick.height} · ${Math.round(pick.bytes / 1024)}KB`,
      },
    });
    await this.loadAvatars();
    return asset;
  }

  /** 供界面在只改指针（移除/切回）后重新取一次头像 */
  async loadAvatarState() {
    await this.loadAvatars();
    this.emit({});
  }

  /** 切回历史头像：只是把指针指回旧资源，资源本身早就在库里 */
  async useAvatar(assetId: string) {
    const all = await this.db.getAll<ImageAsset>(STORE.assets);
    const asset = all.find((a) => a.id === assetId);
    if (!asset) throw new Error('这张头像资源不存在');
    await this.updateSettings({
      profile: { avatarId: asset.id, avatarAt: asset.createdAt, avatarOrigin: asset.originName },
    });
    await this.loadAvatars();
  }

  async renameProfile(name: string) {
    const clean = name.trim().slice(0, 20);
    if (!clean) throw new Error('昵称不能为空');
    await this.updateSettings({ profile: { name: clean } });
  }

  setSync(patch: Partial<SyncState>) {
    this.emit({ sync: { ...this.state.sync, ...patch } });
  }

  pushLog(entry: SyncLogEntry) {
    this.emit({ logs: [entry, ...this.state.logs].slice(0, 50) });
  }

  setError(message: string | null) {
    this.emit({ error: message });
  }

  // ---------- 提交操作 ----------
  private async commit(
    entityType: EntityType,
    entityId: string,
    op: OpType,
    patch: Record<string, Json>,
    note?: string,
    source: ChangeOp['source'] = 'local',
  ): Promise<ChangeOp> {
    const entity = this.getEntity(entityType, entityId);
    const change: ChangeOp = {
      id: newId(),
      hlc: this.clock.now(),
      deviceId: this.state.deviceId,
      seq: ++this.seq,
      entityType,
      entityId,
      op,
      patch,
      baseRev: entity?.rev ?? 0,
      baseHlc: entity?.lastHlc || '',
      at: Date.now(),
      source,
      note,
    };

    // 先落日志（审计），再更新投影
    await this.db.put(STORE.ops, change);
    this.seen.add(change.id);

    const out = applyOp(entity, change);
    await this.db.put(STORE.entities, out.entity);
    if (out.conflicts.length) {
      await this.db.putAll(STORE.conflicts, out.conflicts);
    }

    this.replaceEntity(out.entity);
    if (out.conflicts.length) {
      this.emit({ conflicts: [...this.state.conflicts, ...out.conflicts] });
    } else {
      this.emit();
    }

    await this.setMeta('localSeq', this.seq);
    await this.setMeta('hlc', this.clock.current());

    if (source === 'local') {
      this.localOpsQueue.push(change);
      this.localOpsListeners.forEach((cb) => cb([change]));
    }
    return change;
  }

  private replaceEntity(entity: Entity) {
    const { tasks, lists, groups } = this.state;
    if (entity.type === 'task') {
      const i = tasks.findIndex((t) => t.id === entity.id);
      const next = [...tasks];
      if (i >= 0) next[i] = entity as Task;
      else next.push(entity as Task);
      this.state.tasks = next;
    } else if (entity.type === 'list') {
      const i = lists.findIndex((t) => t.id === entity.id);
      const next = [...lists];
      if (i >= 0) next[i] = entity as TaskList;
      else next.push(entity as TaskList);
      this.state.lists = next;
    } else {
      const i = groups.findIndex((t) => t.id === entity.id);
      const next = [...groups];
      if (i >= 0) next[i] = entity as Group;
      else next.push(entity as Group);
      this.state.groups = next;
    }
  }

  getEntity(type: EntityType, id: string): Entity | null {
    const list =
      type === 'task' ? this.state.tasks : type === 'list' ? this.state.lists : this.state.groups;
    return (list as Entity[]).find((e) => e.id === id) || null;
  }

  // ---------- 业务命令 ----------
  get inboxListId(): string {
    return (this.state.lists.find((l) => !l.deleted) || this.state.lists[0])?.id || '';
  }

  async createTask(input: Partial<Task> & { title: string }): Promise<string> {
    const id = newId();
    const patch: Record<string, Json> = {
      title: input.title,
      notes: input.notes ?? '',
      listId: input.listId || this.inboxListId,
      completed: false,
      completedAt: null,
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime ?? null,
      priority: (input.priority ?? 0) as number,
      starred: input.starred ?? false,
      myDayDate: input.myDayDate ?? null,
      steps: (input.steps ?? []) as unknown as Json,
      sortKey: Date.now(),
    };
    await this.commit('task', id, 'create', patch, '创建任务');
    return id;
  }

  updateTask(id: string, patch: Partial<Task>, note?: string) {
    // 值没变就不写操作：避免「点一下、blur 一次」在历史里留下一串同内容的记录
    const cur = this.state.tasks.find((x) => x.id === id);
    if (!cur) return Promise.resolve(null);
    const changed = Object.entries(patch).some(([k, v]) => {
      const old = (cur as unknown as Record<string, unknown>)[k];
      if (v && typeof v === 'object') return JSON.stringify(old) !== JSON.stringify(v);
      return old !== v;
    });
    if (!changed) return Promise.resolve(null);
    return this.commit('task', id, 'update', patch as Record<string, Json>, note || '修改任务');
  }

  toggleTask(id: string) {
    const t = this.state.tasks.find((x) => x.id === id);
    if (!t) return Promise.resolve(null);
    return this.commit('task', id, t.completed ? 'reopen' : 'complete', {}, t.completed ? '取消完成' : '完成任务');
  }

  deleteTask(id: string) {
    return this.commit('task', id, 'delete', {}, '移入回收站');
  }

  restoreTask(id: string) {
    return this.commit('task', id, 'restore', {}, '从回收站恢复');
  }

  addToMyDay(id: string) {
    return this.commit('task', id, 'update', { myDayDate: today() }, '加入我的一天');
  }

  removeFromMyDay(id: string) {
    return this.commit('task', id, 'update', { myDayDate: null }, '移出我的一天');
  }

  toggleStar(id: string) {
    const t = this.state.tasks.find((x) => x.id === id);
    if (!t) return Promise.resolve(null);
    return this.commit('task', id, 'update', { starred: !t.starred }, t.starred ? '取消星标' : '加星标');
  }

  async createList(name: string, color = '#0f6cbd', groupId: string | null = null): Promise<string> {
    const id = newId();
    await this.commit('list', id, 'create', { name, color, groupId, sortKey: Date.now() }, '创建清单');
    return id;
  }

  async createGroup(name: string): Promise<string> {
    const id = newId();
    await this.commit('group', id, 'create', { name, sortKey: Date.now() }, '创建分组');
    return id;
  }

  updateList(id: string, patch: Partial<TaskList>) {
    return this.commit('list', id, 'update', patch as Record<string, Json>, '修改清单');
  }

  /** 重命名清单：改动前后都写进操作日志，历史里能看出「原名 → 新名」 */
  async renameList(id: string, name: string, color?: string) {
    const l = this.state.lists.find((x) => x.id === id);
    const next = name.trim().slice(0, 20);
    if (!l || !next) return null;
    const patch: Record<string, Json> = {};
    const parts: string[] = [];
    if (next !== l.name) {
      patch.name = next;
      parts.push(`重命名清单「${l.name}」→「${next}」`);
    }
    if (color && color !== l.color) {
      patch.color = color;
      parts.push(`修改清单颜色 ${l.color} → ${color}`);
    }
    if (!parts.length) return null;
    return this.commit('list', id, 'update', patch, parts.join('；'));
  }

  /** 重命名分组 */
  async renameGroup(id: string, name: string) {
    const g = this.state.groups.find((x) => x.id === id);
    const next = name.trim().slice(0, 20);
    if (!g || !next || next === g.name) return null;
    return this.commit('group', id, 'update', { name: next }, `重命名分组「${g.name}」→「${next}」`);
  }

  // ---------- 侧栏排序（拖拽） ----------
  /**
   * 把清单放进指定分组并落到 order 指定的位置。
   * order 是「拖完之后」该分组内的完整清单序列（含被拖动的这一条），
   * 新 sortKey 取相邻两条的中点 —— 正常一次拖拽只产生一条操作，
   * 日志里能看到「拖拽调整顺序 / 移动到分组」，不会覆盖历史。
   */
  async moveList(listId: string, groupId: string | null, order: string[]) {
    const list = this.state.lists.find((l) => l.id === listId);
    const idx = order.indexOf(listId);
    if (!list || idx < 0) return;

    const prevId = idx > 0 ? order[idx - 1] : null;
    const nextId = idx < order.length - 1 ? order[idx + 1] : null;
    const prev = prevId ? this.state.lists.find((l) => l.id === prevId) : undefined;
    const next = nextId ? this.state.lists.find((l) => l.id === nextId) : undefined;

    const STEP = 1000;
    let key: number;
    if (prev && next) {
      // 间距被反复对半压缩到不可再分时，重排整组，避免出现相等 sortKey
      if (Math.abs(next.sortKey - prev.sortKey) < 0.001) {
        await this.resequenceLists(order, groupId);
        return;
      }
      key = (prev.sortKey + next.sortKey) / 2;
    } else if (prev) {
      key = prev.sortKey + STEP;
    } else if (next) {
      key = next.sortKey - STEP;
    } else {
      key = Date.now();
    }

    const movedGroup = (list.groupId || null) !== groupId;
    const patch: Record<string, Json> = { sortKey: key };
    if (movedGroup) patch.groupId = groupId;

    const groupName = groupId ? this.state.groups.find((g) => g.id === groupId)?.name : null;
    const note = movedGroup
      ? groupName
        ? `拖拽移动到分组「${groupName}」`
        : '拖拽移出分组，放回清单根目录'
      : '拖拽调整清单顺序';
    await this.commit('list', listId, 'update', patch, note);
  }

  /** 同组内 sortKey 挤在一起时，按 order 重新拉开间距 */
  private async resequenceLists(order: string[], groupId: string | null) {
    const base = Date.now();
    for (let i = 0; i < order.length; i += 1) {
      const l = this.state.lists.find((x) => x.id === order[i]);
      if (!l) continue;
      const sortKey = base + i * 1000;
      const reg = (l.groupId || null) !== groupId;
      if (!reg && l.sortKey === sortKey) continue;
      await this.commit(
        'list',
        l.id,
        'update',
        reg ? { sortKey, groupId } : { sortKey },
        '整理清单顺序',
      );
    }
  }

  /** 分组排序：与清单同一套逻辑 */
  async moveGroup(groupId: string, order: string[]) {
    const group = this.state.groups.find((g) => g.id === groupId);
    const idx = order.indexOf(groupId);
    if (!group || idx < 0) return;

    const prev = idx > 0 ? this.state.groups.find((g) => g.id === order[idx - 1]) : undefined;
    const next = idx < order.length - 1 ? this.state.groups.find((g) => g.id === order[idx + 1]) : undefined;

    let key: number;
    if (prev && next) {
      if (Math.abs(next.sortKey - prev.sortKey) < 0.001) {
        const base = Date.now();
        for (let i = 0; i < order.length; i += 1) {
          const g = this.state.groups.find((x) => x.id === order[i]);
          if (!g || g.sortKey === base + i * 1000) continue;
          await this.commit('group', g.id, 'update', { sortKey: base + i * 1000 }, '整理分组顺序');
        }
        return;
      }
      key = (prev.sortKey + next.sortKey) / 2;
    } else if (prev) {
      key = prev.sortKey + 1000;
    } else if (next) {
      key = next.sortKey - 1000;
    } else {
      key = Date.now();
    }

    await this.commit('group', groupId, 'update', { sortKey: key }, '拖拽调整分组顺序');
  }

  // ---------- 同步入口 ----------
  /** 接收远端操作：幂等（按操作 ID 去重）+ 逐条落日志 */
  async applyRemote(ops: ChangeOp[], channel: 'webdav' | 'lan' | 'import'): Promise<{ applied: number; conflicts: number }> {
    let applied = 0;
    let conflicts = 0;
    const incoming = ops
      .filter((op) => op && op.id && !this.seen.has(op.id))
      .sort((a, b) => cmpHlc(a.hlc, b.hlc) || (a.deviceId < b.deviceId ? -1 : 1) || a.seq - b.seq);

    for (const op of incoming) {
      this.clock.observe(op.hlc);
      this.seen.add(op.id);
      const key = entityKey(op.entityType, op.entityId);
      const prev = this.getEntity(op.entityType, op.entityId);
      const out = applyOp(prev, { ...op, source: channel });
      await this.db.put(STORE.ops, { ...op, source: channel });
      await this.db.put(STORE.entities, out.entity);
      this.replaceEntity(out.entity);
      if (out.conflicts.length) {
        await this.db.putAll(STORE.conflicts, out.conflicts);
        conflicts += out.conflicts.length;
      }
      applied += 1;
      void key;
    }

    if (conflicts) {
      const stored = await this.db.getAll<ConflictRecord>(STORE.conflicts);
      this.emit({ conflicts: stored.filter((c) => !c.resolved) });
    } else if (applied) {
      this.emit();
    }

    await this.setMeta('hlc', this.clock.current());
    return { applied, conflicts };
  }

  /** 本设备尚未上传的操作（按 seq 游标），用于 WebDAV 分段追加 */
  async localOpsAfter(seq: number): Promise<ChangeOp[]> {
    const all = await this.db.getAllByIndex<ChangeOp>(STORE.ops, 'deviceSeq', IDBKeyRange.bound(
      [this.state.deviceId, seq + 1],
      [this.state.deviceId, Number.MAX_SAFE_INTEGER],
    ));
    return all.sort((a, b) => a.seq - b.seq);
  }

  async allOps(): Promise<ChangeOp[]> {
    const all = await this.db.getAll<ChangeOp>(STORE.ops);
    return all.sort((a, b) => cmpHlc(a.hlc, b.hlc));
  }

  async history(type: EntityType, id: string): Promise<ChangeOp[]> {
    const ops = await this.db.getAllByIndex<ChangeOp>(STORE.ops, 'entity', [type, id]);
    return ops.sort((a, b) => cmpHlc(b.hlc, a.hlc));
  }

  getCursor(k: string): Promise<number> {
    return this.meta<number>(k).then((v) => v ?? 0);
  }
  setCursor(k: string, v: number) {
    return this.setMeta(k, v);
  }
  getString(k: string): Promise<string> {
    return this.meta<string>(k).then((v) => v ?? '');
  }
  setString(k: string, v: string) {
    return this.setMeta(k, v);
  }

  /** 处理冲突：把用户选择的值作为一条新的 update 操作写入（历史里同样留痕） */
  async resolveConflict(conflictId: string, keep: 'winner' | 'loser') {
    const c = this.state.conflicts.find((x) => x.id === conflictId);
    if (!c) return;
    const value = keep === 'winner' ? c.winner.value : c.loser.value;
    await this.commit(
      c.entityType,
      c.entityId,
      'update',
      { [c.field]: value },
      `解决冲突：保留${keep === 'winner' ? '较新' : '较早'}值（${c.field}）`,
    );
    const next = { ...c, resolved: true, resolution: keep === 'winner' ? 'keep-winner' : 'keep-loser' } as ConflictRecord;
    await this.db.put(STORE.conflicts, next);
    this.emit({ conflicts: this.state.conflicts.filter((x) => x.id !== conflictId) });
  }

  // ---------- 导入导出 ----------
  /**
   * 完整备份：操作日志 + 元信息。
   * 与任务快照不同，它包含每一次修改的原始记录，导入后能重建出完全一致的数据。
   */
  async exportBackup(): Promise<string> {
    const ops = await this.allOps();
    const file = buildBackup({
      tasks: this.state.tasks,
      lists: this.state.lists,
      groups: this.state.groups,
      ops,
      deviceId: this.state.deviceId,
      appVersion: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0-dev',
    });
    return JSON.stringify(file, null, 2);
  }

  /** 任务表格：给人看 / 给 Excel 看，不含历史 */
  async exportCsv(): Promise<string> {
    // BOM 让 Excel 正确识别 UTF-8 中文
    return '\uFEFF' + tasksToCsv(this.state.tasks, this.state.lists);
  }

  /** 导入备份：自动识别 v0.1 导出、v2 备份与裸数组 */
  async importBackup(text: string): Promise<{ applied: number; conflicts: number; skipped: number }> {
    const parsed = parseBackup(text);
    const result = await this.applyRemote(parsed.ops, 'import');
    return { ...result, skipped: parsed.skipped };
  }

  /** 兼容旧调用 */
  async exportAll(): Promise<string> {
    return this.exportBackup();
  }

  async importAll(json: string): Promise<{ applied: number; conflicts: number }> {
    const { applied, conflicts } = await this.importBackup(json);
    return { applied, conflicts };
  }
}

export function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const store = new TodoStore();
