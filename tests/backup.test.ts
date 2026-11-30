import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_FORMAT, buildBackup, csvCell, parseBackup, tasksToCsv } from '../src/core/backup';
import type { ChangeOp, Task, TaskList } from '../src/core/types';

function makeTask(partial: Partial<Task> = {}): Task {
  return {
    id: 't1',
    key: 'task:t1',
    type: 'task',
    rev: 1,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    deleted: false,
    lastHlc: '0000000000001-000000',
    fieldMeta: {},
    title: '写周报',
    notes: '',
    listId: 'l1',
    completed: false,
    completedAt: null,
    dueDate: '2026-12-01',
    dueTime: '09:30',
    priority: 2,
    starred: false,
    myDayDate: null,
    steps: [],
    sortKey: 1,
    ...partial,
  } as Task;
}

function makeList(partial: Partial<TaskList> = {}): TaskList {
  return {
    id: 'l1',
    key: 'list:l1',
    type: 'list',
    rev: 1,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    deleted: false,
    lastHlc: '0000000000001-000000',
    fieldMeta: {},
    name: '工作',
    color: '#0f6cbd',
    groupId: null,
    sortKey: 1,
    ...partial,
  } as TaskList;
}

const OP: ChangeOp = {
  id: 'op1',
  hlc: '0000000000001-000000',
  deviceId: 'dev-a',
  seq: 1,
  entityType: 'task',
  entityId: 't1',
  op: 'create',
  patch: { title: '写周报' },
  baseRev: 0,
  at: 1700000000000,
  source: 'local',
};

test('备份文件带元信息，条数只统计未删除实体', () => {
  const file = buildBackup({
    tasks: [makeTask(), makeTask({ id: 't2', deleted: true })],
    lists: [makeList(), makeList({ id: 'l2', deleted: true })],
    groups: [{ id: 'g1' }],
    ops: [OP],
    deviceId: 'dev-a',
    appVersion: '0.2.0',
    now: new Date('2026-11-30T12:00:00Z'),
  });
  assert.equal(file.format, BACKUP_FORMAT);
  assert.equal(file.version, 2);
  assert.equal(file.appVersion, '0.2.0');
  assert.equal(file.exportedAt, '2026-11-30T12:00:00.000Z');
  assert.deepEqual(file.counts, { tasks: 1, lists: 1, groups: 1, ops: 1 });
});

test('能解析 v2 备份、v0.1 旧导出与裸数组', () => {
  const v2 = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 2, ops: [OP] }));
  assert.equal(v2.ops.length, 1);
  assert.equal(v2.legacy, false);

  const legacy = parseBackup(JSON.stringify({ format: 'todo-mvp/oplog', version: 1, ops: [OP] }));
  assert.equal(legacy.ops.length, 1);
  assert.equal(legacy.legacy, true);

  const bare = parseBackup(JSON.stringify([OP]));
  assert.equal(bare.ops.length, 1);
  assert.equal(bare.meta, null);
});

test('跳过损坏记录并报告条数；没有可用记录时给出明确错误', () => {
  const mixed = parseBackup(JSON.stringify({ format: BACKUP_FORMAT, ops: [OP, { id: 'bad' }] }));
  assert.equal(mixed.ops.length, 1);
  assert.equal(mixed.skipped, 1);

  assert.throws(() => parseBackup(''), /文件是空的/);
  assert.throws(() => parseBackup('{oops'), /不是有效的 JSON/);
  assert.throws(() => parseBackup(JSON.stringify({ format: 'unknown', ops: [] })), /无法识别的备份格式/);
  assert.throws(() => parseBackup(JSON.stringify({ format: BACKUP_FORMAT, ops: [{ id: 'x' }] })), /没有可用的操作记录/);
});

test('CSV 单元格处理引号、逗号、换行与公式注入', () => {
  assert.equal(csvCell('普通'), '普通');
  assert.equal(csvCell('含,逗号'), '"含,逗号"');
  assert.equal(csvCell('含"引号"'), '"含""引号"""');
  assert.equal(csvCell('两\n行'), '"两\n行"');
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell(null), '');
});

test('任务表格：表头、清单名替换、步骤计数与回收站过滤', () => {
  const csv = tasksToCsv(
    [
      makeTask({ steps: [{ id: 's1', text: 'a', done: true }, { id: 's2', text: 'b', done: false }] }),
      makeTask({ id: 't2', deleted: true, title: '已删除' }),
      makeTask({ id: 't3', listId: 'missing', notes: '第一行\n第二行' }),
    ],
    [makeList()],
  );
  const lines = csv.split('\r\n');
  assert.equal(lines[0], '标题,清单,状态,优先级,截止日期,截止时间,星标,步骤,备注,创建时间,更新时间');
  assert.equal(lines.length, 3);
  assert.match(lines[1], /写周报,工作,进行中,中,2026-12-01,09:30,否,1\/2/);
  assert.match(lines[2], /"第一行\n第二行"/);
  assert.ok(!csv.includes('已删除'));
});
