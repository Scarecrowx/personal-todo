import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { TodoStore } from '../src/core/store';
import { applyOp, materialize } from '../src/core/merge';
import { formatHlc } from '../src/core/ids';
import type { ChangeOp } from '../src/core/types';

const dbName = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

test('本地持久化：创建、修改、完成都能写进操作日志并可回放', async () => {
  const s = new TodoStore();
  await s.init(dbName('t1'), { seed: false });
  const listId = await s.createList('工作');
  const taskId = await s.createTask({ title: '写立项文档', listId });

  await s.updateTask(taskId, { notes: '补充风险章节' }, '修改备注');
  await s.toggleTask(taskId);

  const task = s.state.tasks.find((t) => t.id === taskId)!;
  assert.equal(task.title, '写立项文档');
  assert.equal(task.notes, '补充风险章节');
  assert.equal(task.completed, true);
  assert.ok(task.completedAt);

  const history = await s.history('task', taskId);
  assert.ok(history.length >= 3, '历史里应包含创建、修改、完成三条以上记录');
  assert.ok(history.some((o) => o.op === 'create'));
  assert.ok(history.some((o) => o.op === 'complete'));
});

test('删除是软删除，历史与实体都保留', async () => {
  const s = new TodoStore();
  await s.init(dbName('t2'), { seed: false });
  const listId = await s.createList('生活');
  const id = await s.createTask({ title: '买牛奶', listId });
  await s.deleteTask(id);

  const task = s.state.tasks.find((t) => t.id === id)!;
  assert.equal(task.deleted, true);
  assert.equal(s.state.tasks.length, 1, '物理上仍然存在');

  await s.restoreTask(id);
  assert.equal(s.state.tasks.find((t) => t.id === id)!.deleted, false);

  const history = await s.history('task', id);
  assert.ok(history.some((o) => o.op === 'delete'));
  assert.ok(history.some((o) => o.op === 'restore'));
});

test('重启后从操作日志还原出同样的数据', async () => {
  const name = dbName('t3');
  const a = new TodoStore();
  await a.init(name, { seed: false });
  const listId = await a.createList('项目');
  const id = await a.createTask({ title: '回归测试', listId, priority: 2 });
  await a.updateTask(id, { dueDate: '2026-12-31' });

  const b = new TodoStore();
  await b.init(name, { seed: false });
  const task = b.state.tasks.find((t) => t.id === id)!;
  assert.equal(task.title, '回归测试');
  assert.equal(task.priority, 2);
  assert.equal(task.dueDate, '2026-12-31');
  assert.equal(b.state.lists.length, 1);
});

test('两台设备并发改同一字段：各自保留冲突，最终状态一致', async () => {
  const a = new TodoStore();
  await a.init(dbName('ta'), { seed: false });
  const listId = await a.createList('共同清单');
  const id = await a.createTask({ title: '初始标题', listId });

  const b = new TodoStore();
  await b.init(dbName('tb'), { seed: false });
  await b.applyRemote(await a.localOpsAfter(0), 'lan');

  // 双方在同一修订基础上各改一次
  await a.updateTask(id, { title: 'A 改的标题' }, 'A 修改');
  await b.updateTask(id, { title: 'B 改的标题' }, 'B 修改');

  const aOps = await a.localOpsAfter(0);
  const bOps = await b.localOpsAfter(0);
  await a.applyRemote(bOps, 'lan');
  await b.applyRemote(aOps, 'lan');

  const ta = a.state.tasks.find((t) => t.id === id)!;
  const tb = b.state.tasks.find((t) => t.id === id)!;
  assert.equal(ta.title, tb.title, '两端最终必须一致');
  assert.ok(a.state.conflicts.length >= 1, 'A 端应记录冲突');
  assert.ok(b.state.conflicts.length >= 1, 'B 端应记录冲突');
  assert.ok(a.state.conflicts[0].loser.value, '冲突里保留被覆盖的值');
});

test('导出再导入：数据不丢，操作不重复', async () => {
  const a = new TodoStore();
  await a.init(dbName('te1'), { seed: false });
  const listId = await a.createList('备份清单');
  const id = await a.createTask({ title: '导出测试', listId });
  await a.updateTask(id, { starred: true });

  const dump = await a.exportAll();

  const b = new TodoStore();
  await b.init(dbName('te2'), { seed: false });
  const r1 = await b.importAll(dump);
  assert.ok(r1.applied > 0);
  assert.equal(b.state.tasks.find((t) => t.id === id)!.title, '导出测试');
  assert.equal(b.state.tasks.find((t) => t.id === id)!.starred, true);

  // 再导入一次不应产生重复实体
  const before = b.state.tasks.length;
  await b.importAll(dump);
  assert.equal(b.state.tasks.length, before);
});

test('拖拽排序：只写一条操作，顺序重启后仍保留', async () => {
  const name = dbName('t-order');
  const s = new TodoStore();
  await s.init(name, { seed: false });
  const a = await s.createList('A');
  const b = await s.createList('B');
  const c = await s.createList('C');

  const order = (st: TodoStore) =>
    st.state.lists
      .filter((l) => [a, b, c].includes(l.id))
      .slice()
      .sort((x, y) => x.sortKey - y.sortKey)
      .map((l) => l.name)
      .join('');

  const before = await s.history('list', c);
  await s.moveList(c, null, [c, a, b]);
  const after = await s.history('list', c);
  assert.equal(after.length, before.length + 1, '一次拖拽只应产生一条操作');
  assert.equal(after[0].note, '拖拽调整清单顺序', '历史按时间倒序，第一条是最新操作');
  assert.equal(order(s), 'CAB', '内存里的顺序应立刻变成 C、A、B');

  const again = new TodoStore();
  await again.init(name, { seed: false });
  assert.equal(order(again), 'CAB', '重启后从操作日志还原出的顺序应一致');
});

test('跨分组拖拽：改 groupId 并记录来源分组', async () => {
  const s = new TodoStore();
  await s.init(dbName('t-move'), { seed: false });
  const g1 = await s.createGroup('工作');
  const g2 = await s.createGroup('生活');
  const a = await s.createList('A', '#000', g1);
  const b = await s.createList('B', '#000', g1);
  const c = await s.createList('C', '#000', g1);

  // C 拖到 g2，A/B 留在 g1
  await s.moveList(c, g2, [c]);
  const moved = s.state.lists.find((l) => l.id === c)!;
  assert.equal(moved.groupId, g2);
  const history = await s.history('list', c);
  assert.equal(history[0].note, '拖拽移动到分组「生活」');

  // 再拖回根目录
  await s.moveList(c, null, [a, b, c]);
  assert.equal(s.state.lists.find((l) => l.id === c)!.groupId, null);
  assert.equal(s.state.lists.find((l) => l.id === c)!.sortKey > s.state.lists.find((l) => l.id === b)!.sortKey, true);
});

test('分组顺序也能调整，且不覆盖历史', async () => {
  const s = new TodoStore();
  await s.init(dbName('t-group'), { seed: false });
  const g1 = await s.createGroup('工作');
  const g2 = await s.createGroup('生活');
  const g3 = await s.createGroup('学习');

  await s.moveGroup(g3, [g3, g1, g2]);
  assert.equal(
    s.state.groups
      .filter((g) => [g1, g2, g3].includes(g.id))
      .slice()
      .sort((a, b) => a.sortKey - b.sortKey)
      .map((g) => g.name)
      .join(''),
    '学习工作生活',
  );
  const history = await s.history('group', g3);
  assert.equal(history[0].note, '拖拽调整分组顺序');
});

test('重命名清单/分组：改一个字段记一条，旧名留在历史里', async () => {
  const s = new TodoStore();
  await s.init(dbName('t-rename'), { seed: false });
  const listId = await s.createList('家务采购', '#0f7c2a');
  const groupId = await s.createGroup('生活');

  await s.renameList(listId, '家务与采购');
  const list = s.state.lists.find((l) => l.id === listId)!;
  assert.equal(list.name, '家务与采购');
  const listHistory = await s.history('list', listId);
  assert.equal(listHistory[0].note, '重命名清单「家务采购」→「家务与采购」');

  // 同时改名 + 改色：仍然只写一条操作，note 里两件事都写明
  await s.renameList(listId, '采购清单', '#d13438');
  const list2 = s.state.lists.find((l) => l.id === listId)!;
  assert.equal(list2.name, '采购清单');
  assert.equal(list2.color, '#d13438');
  const h2 = await s.history('list', listId);
  assert.equal(h2[0].note, '重命名清单「家务与采购」→「采购清单」；修改清单颜色 #0f7c2a → #d13438');
  assert.equal(h2.length, listHistory.length + 1, '一次操作只多一条记录');

  // 名字没变就不写操作
  const before = (await s.history('list', listId)).length;
  await s.renameList(listId, '采购清单', '#d13438');
  assert.equal((await s.history('list', listId)).length, before);

  await s.renameGroup(groupId, '生活家');
  assert.equal(s.state.groups.find((g) => g.id === groupId)!.name, '生活家');
  const gh = await s.history('group', groupId);
  assert.equal(gh[0].note, '重命名分组「生活」→「生活家」');
});

test('值没变就不写操作：日期选择器的 blur/Enter 双重触发不会留重复记录', async () => {
  const s = new TodoStore();
  await s.init(dbName('t-noop'), { seed: false });
  const listId = await s.createList('工作');
  const id = await s.createTask({ title: '对稿', listId });

  await s.updateTask(id, { dueDate: '2026-12-30' }, '设置截止日期');
  const once = (await s.history('task', id)).length;

  // 同一个值再提交三次（blur + Enter + 点确认）都应被拦掉
  await s.updateTask(id, { dueDate: '2026-12-30' }, '设置截止日期');
  await s.updateTask(id, { dueDate: '2026-12-30' }, '设置截止日期');
  await s.updateTask(id, { dueDate: '2026-12-30' }, '设置截止日期');
  assert.equal((await s.history('task', id)).length, once, '重复提交不产生新记录');

  // 步骤数组内容相同时同样不写
  const steps = [{ id: 'x1', text: '写大纲', done: false }];
  await s.updateTask(id, { steps }, '修改步骤');
  const afterSteps = (await s.history('task', id)).length;
  await s.updateTask(id, { steps: [{ id: 'x1', text: '写大纲', done: false }] }, '修改步骤');
  assert.equal((await s.history('task', id)).length, afterSteps);

  // 真改了还是要留痕
  await s.updateTask(id, { dueDate: '2026-12-31' }, '设置截止日期');
  const h = await s.history('task', id);
  assert.equal(h[0].note, '设置截止日期');
  assert.equal(s.state.tasks.find((t) => t.id === id)!.dueDate, '2026-12-31');
});

test('同一毫秒产生完全相同的 HLC：按设备号决出唯一赢家，换个到达顺序也一致', () => {
  // 造一条基线：设备 dev-0 创建任务
  const create: ChangeOp = {
    id: 'op-create',
    entityType: 'task',
    entityId: 'tie-task',
    op: 'create',
    patch: { title: '初始标题', listId: 'l1' },
    baseRev: 0,
    hlc: formatHlc(1000, 0),
    deviceId: 'dev-0',
    source: 'local',
    seq: 1,
    at: 1000,
  };
  const base = materialize(create);

  // 两台设备在同一毫秒、同一计数器上写同一个字段：HLC 字符串完全相同
  const sameHlc = formatHlc(2000, 0);
  const opA: ChangeOp = {
    id: 'op-a',
    entityType: 'task',
    entityId: 'tie-task',
    op: 'update',
    patch: { title: 'A 改的标题' },
    baseRev: base.rev,
    baseHlc: base.lastHlc,
    hlc: sameHlc,
    deviceId: 'dev-aaa',
    source: 'local',
    seq: 2,
    at: 2000,
  };
  const opB: ChangeOp = { ...opA, id: 'op-b', patch: { title: 'B 改的标题' }, deviceId: 'dev-bbb' };

  const applyBoth = (first: ChangeOp, second: ChangeOp) => {
    const one = applyOp(base, first);
    const two = applyOp(one.entity, second);
    const title = (two.entity as unknown as { title: string }).title;
    return { title, conflicts: one.conflicts.length + two.conflicts.length };
  };

  const ab = applyBoth(opA, opB);
  const ba = applyBoth(opB, opA);

  assert.equal(ab.title, ba.title, '到达顺序不能影响最终值，否则两端会永久分叉');
  assert.equal(ab.title, 'B 改的标题', '设备号大的那边赢（确定性规则）');
  assert.equal(ab.conflicts, 1, '并发只产生一条冲突记录');
  assert.equal(ba.conflicts, 1);
});
