/**
 * 核心数据模型。
 *
 * 设计前提：所有修改都是「操作日志（ChangeOp）」里的一条不可变记录，
 * 实体上的字段只是这些操作归并后的当前投影。任何界面操作都不会原地覆盖历史。
 */

export type EntityType = 'task' | 'list' | 'group';

export type OpType =
  | 'create' // 新建实体
  | 'update' // 修改字段
  | 'complete' // 完成任务
  | 'reopen' // 取消完成
  | 'delete' // 移入回收站（软删除，物理不删）
  | 'restore'; // 从回收站恢复

export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** 字段级元信息：记录这个字段最后被谁、在哪一刻、第几个修订写入 */
export interface FieldMeta {
  hlc: string;
  deviceId: string;
  rev: number;
}

export interface ChangeOp {
  /** 操作唯一 ID（时间有序），同时作为幂等键 */
  id: string;
  /** 混合逻辑时钟，字符串可直接字典序比较 */
  hlc: string;
  deviceId: string;
  /** 单设备单调递增序号，用于分段落盘 */
  seq: number;
  entityType: EntityType;
  entityId: string;
  op: OpType;
  /** 仅包含本次变化的字段，值即新值 */
  patch: Record<string, Json>;
  /** 本操作基于的实体修订号，用于判定并发 */
  baseRev: number;
  /**
   * 本操作基于的实体最后 HLC（提交时实体上的 lastHlc）。
   * 判定并发用「字段上次写入的 HLC 是否晚于它」——这比修订号可靠：
   * 修订号只要求两端对同一实体的历史步数完全一致，任何一次补写/重放差异都会让它失准，
   * 结果是两台设备改了同一字段却不报冲突（静默覆盖）。早期日志没有这个字段，回退到 baseRev。
   */
  baseHlc?: string;
  /** 设备墙上时间，仅用于展示 */
  at: number;
  /** 来源，用于在历史里区分本地操作与同步进来的操作 */
  source: 'local' | 'webdav' | 'lan' | 'import';
  /** 人可读的变更说明，如「修改标题」「加入我的一天」 */
  note?: string;
}

export interface Step {
  id: string;
  text: string;
  done: boolean;
}

export interface EntityBase {
  id: string;
  key: string; // `${type}:${id}`，IndexedDB 主键
  type: EntityType;
  rev: number;
  createdAt: number;
  updatedAt: number;
  deleted: boolean;
  deletedAt?: number;
  lastHlc: string;
  /** 字段 → 最后写入者，冲突判定与「谁改的」都要用 */
  fieldMeta: Record<string, FieldMeta>;
}

export interface Task extends EntityBase {
  type: 'task';
  title: string;
  notes: string;
  listId: string;
  completed: boolean;
  completedAt?: number | null;
  dueDate?: string | null; // YYYY-MM-DD
  dueTime?: string | null; // HH:mm
  priority: 0 | 1 | 2 | 3; // 0 无 1 低 2 中 3 高
  starred: boolean;
  myDayDate?: string | null; // 加入「我的一天」的日期
  steps: Step[];
  sortKey: number;
}

export interface TaskList extends EntityBase {
  type: 'list';
  name: string;
  color: string;
  groupId: string | null;
  sortKey: number;
}

export interface Group extends EntityBase {
  type: 'group';
  name: string;
  sortKey: number;
}

export type Entity = Task | TaskList | Group;

/** 冲突记录：同一字段在两台设备上被并发改动时，两条值都留档 */
export interface ConflictRecord {
  id: string;
  entityType: EntityType;
  entityId: string;
  field: string;
  winner: { value: Json; hlc: string; deviceId: string; at: number };
  loser: { value: Json; hlc: string; deviceId: string; at: number };
  createdAt: number;
  resolved: boolean;
  resolution?: 'keep-winner' | 'keep-loser' | 'manual';
}

export interface SyncLogEntry {
  at: number;
  channel: 'webdav' | 'lan';
  direction: 'push' | 'pull' | 'both' | 'test';
  ok: boolean;
  pushed: number;
  pulled: number;
  message: string;
}

export const ENTITY_LABEL: Record<EntityType, string> = {
  task: '任务',
  list: '清单',
  group: '分组',
};

export const OP_LABEL: Record<OpType, string> = {
  create: '创建',
  update: '修改',
  complete: '完成',
  reopen: '取消完成',
  delete: '删除',
  restore: '恢复',
};

/** 字段中文名，历史面板与冲突面板都依赖它 */
export const FIELD_LABEL: Record<string, string> = {
  title: '标题',
  notes: '备注',
  listId: '所属清单',
  completed: '完成状态',
  completedAt: '完成时间',
  dueDate: '截止日期',
  dueTime: '截止时间',
  priority: '优先级',
  starred: '星标',
  myDayDate: '我的一天',
  steps: '步骤',
  sortKey: '排序',
  name: '名称',
  color: '颜色',
  groupId: '所属分组',
};

export function fieldLabel(field: string): string {
  return FIELD_LABEL[field] || field;
}

export function entityKey(type: EntityType, id: string): string {
  return `${type}:${id}`;
}
