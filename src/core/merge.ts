/**
 * 合并引擎（纯函数，无 IO，可脱离浏览器单测）。
 *
 * 冲突策略：
 *  - 逐字段比较，不做整条记录的覆盖 —— 否则「手机改了截止日期」会冲掉「电脑改的备注」。
 *  - 判定并发：字段上次写入来自别的设备，且该字段的修订号晚于本次操作基于的修订号。
 *  - 并发且值不同 → 记一条 ConflictRecord（两条值都留档），再按 HLC 决出当前生效值。
 *  - 无论谁赢，历史里两条操作都在，用户可以随时把输的一方「恢复」回来。
 */

import { cmpHlc } from './ids';
import {
  ChangeOp,
  ConflictRecord,
  Entity,
  EntityType,
  FieldMeta,
  Step,
  entityKey,
} from './types';

export interface ApplyOutcome {
  entity: Entity;
  conflicts: ConflictRecord[];
  /** 被并发写入挡下、未生效的字段 */
  skipped: string[];
}

function stable(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  const obj = v as Record<string, unknown>;
  return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + stable(obj[k])).join(',') + '}';
}

export function isEqualValue(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

const DEFAULTS: Record<EntityType, Record<string, unknown>> = {
  task: {
    title: '',
    notes: '',
    listId: '',
    completed: false,
    completedAt: null,
    dueDate: null,
    dueTime: null,
    priority: 0,
    starred: false,
    myDayDate: null,
    steps: [] as Step[],
    sortKey: 0,
  },
  list: { name: '', color: '#0f6cbd', groupId: null, sortKey: 0 },
  group: { name: '', sortKey: 0 },
};

function baseEntity(type: EntityType, id: string, at: number, hlc: string): Entity {
  return {
    id,
    key: entityKey(type, id),
    type,
    rev: 0,
    createdAt: at,
    updatedAt: at,
    deleted: false,
    lastHlc: hlc,
    fieldMeta: {},
    ...(DEFAULTS[type] as object),
  } as Entity;
}

/** 把操作语义（完成/删除等）翻译成字段变更，保证不同端语义一致 */
export function normalizePatch(op: ChangeOp): Record<string, unknown> {
  const patch: Record<string, unknown> = { ...op.patch };
  switch (op.op) {
    case 'complete':
      patch.completed = true;
      patch.completedAt = op.at;
      break;
    case 'reopen':
      patch.completed = false;
      patch.completedAt = null;
      break;
    case 'delete':
      patch.deleted = true;
      patch.deletedAt = op.at;
      break;
    case 'restore':
      patch.deleted = false;
      patch.deletedAt = null;
      break;
    default:
      break;
  }
  return patch;
}

/** 应用一条操作，返回新的实体投影与产生的冲突 */
export function applyOp(prev: Entity | null, op: ChangeOp): ApplyOutcome {
  const patch = normalizePatch(op);
  const conflicts: ConflictRecord[] = [];
  const skipped: string[] = [];

  let entity: Entity;
  if (!prev) {
    // 正常情况下 create 一定先到；这里兜底处理乱序到达的 update
    entity = baseEntity(op.entityType, op.entityId, op.at, op.hlc);
    entity.createdAt = op.at;
  } else {
    entity = { ...prev, fieldMeta: { ...prev.fieldMeta } };
  }

  for (const [field, rawValue] of Object.entries(patch)) {
    const value = rawValue as never;
    if (field === 'deletedAt' && value === null) {
      delete (entity as unknown as Record<string, unknown>).deletedAt;
    }

    const current = (entity as unknown as Record<string, unknown>)[field];
    const meta: FieldMeta | undefined = entity.fieldMeta[field];

    // 并发判定：字段上一次写入来自别的设备，并且那次写入晚于本次操作基于的状态。
    // 优先用 HLC 比因果：字段最新写入 > 本操作所见状态，说明中间有人插了写。
    // 早期操作日志没有 baseHlc，回退到修订号比较。
    const causalConcurrent =
      typeof op.baseHlc === 'string' && op.baseHlc !== ''
        ? cmpHlc(meta?.hlc || '', op.baseHlc) > 0
        : !!meta && meta.rev > op.baseRev;
    const concurrent =
      !!meta && meta.deviceId !== op.deviceId && causalConcurrent && !isEqualValue(current, value);

    if (concurrent && meta) {
      // HLC 只有「毫秒 + 计数器」，不含设备号：两台设备在同一毫秒写同一字段时
      // 会拿到一模一样的时间戳。这时必须再用设备号做一次确定的比较，
      // 否则两边都认为「自己是新的」，各留各的值 —— 端与端就永久分叉了。
      const byHlc = cmpHlc(meta.hlc, op.hlc);
      const opWins = byHlc < 0 || (byHlc === 0 && meta.deviceId < op.deviceId);
      conflicts.push({
        id: `${op.id}:${field}`,
        entityType: op.entityType,
        entityId: op.entityId,
        field,
        winner: opWins
          ? { value: value as never, hlc: op.hlc, deviceId: op.deviceId, at: op.at }
          : { value: current as never, hlc: meta.hlc, deviceId: meta.deviceId, at: op.at },
        loser: opWins
          ? { value: current as never, hlc: meta.hlc, deviceId: meta.deviceId, at: op.at }
          : { value: value as never, hlc: op.hlc, deviceId: op.deviceId, at: op.at },
        createdAt: Date.now(),
        resolved: false,
      });
      if (!opWins) {
        skipped.push(field);
        continue;
      }
    } else if (meta && meta.deviceId === op.deviceId && meta.rev > op.baseRev) {
      // 同设备乱序：以 HLC 较新者为准，不记冲突
      if (cmpHlc(meta.hlc, op.hlc) > 0) {
        skipped.push(field);
        continue;
      }
    }

    (entity as unknown as Record<string, unknown>)[field] = value;
    entity.fieldMeta[field] = { hlc: op.hlc, deviceId: op.deviceId, rev: entity.rev + 1 };
  }

  entity.rev = (prev?.rev ?? 0) + 1;
  entity.updatedAt = op.at;
  entity.lastHlc = cmpHlc(entity.lastHlc || '', op.hlc) > 0 ? entity.lastHlc : op.hlc;
  if (entity.deleted) {
    entity.deleted = true;
  }
  return { entity, conflicts, skipped };
}

/** 把一条 create 操作展开成完整实体（便于预览与导入） */
export function materialize(op: ChangeOp): Entity {
  return applyOp(null, { ...op, op: 'create' }).entity;
}
