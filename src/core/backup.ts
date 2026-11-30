/**
 * 备份与导出。
 *
 * 设计目标（对齐常见待办 / 笔记类应用的做法，不做私有格式）：
 *  1. 备份文件自带元信息（应用名、版本、导出时间、设备、条数），换机器时能一眼看出是什么；
 *  2. 导入只认「操作日志」，能自动识别旧版导出文件与裸数组，不要求用户选格式；
 *  3. 另给一份 CSV，用 Excel / Numbers 直接打开，方便长期存档与迁移到别的工具。
 *
 * 备份文件仍是纯 JSON，不含任何加密或专有编码，任何编辑器都能读。
 */

import { ChangeOp, Task, TaskList } from './types';

export const BACKUP_FORMAT = 'todo-backup';
export const BACKUP_VERSION = 2;
/** 兼容 v0.1 导出的旧标识 */
const LEGACY_FORMAT = 'todo-mvp/oplog';

export interface BackupCounts {
  tasks: number;
  lists: number;
  groups: number;
  ops: number;
}

export interface BackupMeta {
  app: 'ToDo';
  format: string;
  version: number;
  appVersion: string;
  exportedAt: string;
  deviceId: string;
  counts: BackupCounts;
}

export interface BackupFile extends BackupMeta {
  ops: ChangeOp[];
}

export interface BuildBackupInput {
  tasks: Task[];
  lists: TaskList[];
  groups: { id: string }[];
  ops: ChangeOp[];
  deviceId: string;
  appVersion: string;
  now?: Date;
}

/** 生成备份对象（未序列化，便于单测与将来加字段） */
export function buildBackup(input: BuildBackupInput): BackupFile {
  const at = input.now ?? new Date();
  return {
    app: 'ToDo',
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion: input.appVersion,
    exportedAt: at.toISOString(),
    deviceId: input.deviceId,
    counts: {
      tasks: input.tasks.filter((t) => !t.deleted).length,
      lists: input.lists.filter((l) => !l.deleted).length,
      groups: input.groups.length,
      ops: input.ops.length,
    },
    ops: input.ops,
  };
}

export interface ParsedBackup {
  ops: ChangeOp[];
  meta: Partial<BackupMeta> | null;
  /** 被跳过的损坏记录数 */
  skipped: number;
  /** 是否为 v0.1 及更早的导出格式 */
  legacy: boolean;
}

function isOp(value: unknown): value is ChangeOp {
  if (!value || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.hlc === 'string' &&
    typeof o.entityId === 'string' &&
    typeof o.entityType === 'string' &&
    typeof o.op === 'string' &&
    !!o.patch &&
    typeof o.patch === 'object'
  );
}

/**
 * 解析备份文件。接受三种形态：
 *  - v2 备份：{ format: 'todo-backup', version: 2, ops: [...] }
 *  - v0.1 导出：{ format: 'todo-mvp/oplog', version: 1, ops: [...] }
 *  - 裸数组：[op, op, ...]
 * 解析失败或没有任何有效操作时抛错，错误文案直接给用户看。
 */
export function parseBackup(text: string): ParsedBackup {
  const raw = text.replace(/^\uFEFF/, '').trim();
  if (!raw) throw new Error('文件是空的');

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error('不是有效的 JSON 文件，请选择 ToDo 导出的 .json 备份');
  }

  let opsRaw: unknown;
  let meta: Partial<BackupMeta> | null = null;
  let legacy = false;

  if (Array.isArray(data)) {
    opsRaw = data;
  } else if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    opsRaw = obj.ops;
    const format = typeof obj.format === 'string' ? obj.format : '';
    legacy = format === LEGACY_FORMAT;
    if (format && format !== BACKUP_FORMAT && format !== LEGACY_FORMAT) {
      throw new Error(`无法识别的备份格式：${format}`);
    }
    if (!Array.isArray(opsRaw)) throw new Error('文件里没有找到操作日志（ops）');
    meta = {
      app: 'ToDo',
      format: format || BACKUP_FORMAT,
      version: typeof obj.version === 'number' ? obj.version : undefined,
      appVersion: typeof obj.appVersion === 'string' ? obj.appVersion : undefined,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined,
      deviceId: typeof obj.deviceId === 'string' ? obj.deviceId : undefined,
    };
  } else {
    throw new Error('文件内容不是备份格式');
  }

  const ops = (opsRaw as unknown[]).filter(isOp);
  const skipped = (opsRaw as unknown[]).length - ops.length;
  if (ops.length === 0) throw new Error('备份里没有可用的操作记录');

  return { ops, meta, skipped, legacy };
}

const PRIORITY_LABEL = ['无', '低', '中', '高'];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function fmtTime(ts?: number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * CSV 单元格转义（RFC 4180）。
 * 额外处理 Excel 公式注入：以 = + - @ 开头的文本前面加单引号，避免被当成公式执行。
 */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 任务表格（不含回收站），第一行是表头；调用方负责加 BOM 与文件名 */
export function tasksToCsv(tasks: Task[], lists: TaskList[]): string {
  const listName = new Map(lists.map((l) => [l.id, l.name]));
  const header = [
    '标题',
    '清单',
    '状态',
    '优先级',
    '截止日期',
    '截止时间',
    '星标',
    '步骤',
    '备注',
    '创建时间',
    '更新时间',
  ];
  const rows = tasks
    .filter((t) => !t.deleted)
    .map((t) => {
      const doneSteps = t.steps.filter((s) => s.done).length;
      return [
        t.title,
        listName.get(t.listId) ?? '',
        t.completed ? '已完成' : '进行中',
        PRIORITY_LABEL[t.priority] ?? '无',
        t.dueDate ?? '',
        t.dueTime ?? '',
        t.starred ? '是' : '否',
        t.steps.length ? `${doneSteps}/${t.steps.length}` : '',
        t.notes,
        fmtTime(t.createdAt),
        fmtTime(t.updatedAt),
      ].map(csvCell);
    });
  return [header.map(csvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}

/** 供文件名使用：2026-11-30 */
export function dateStamp(at = new Date()): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
