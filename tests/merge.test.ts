import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOp } from '../src/core/merge';
import type { ChangeOp, Entity } from '../src/core/types';

function op(partial: Partial<ChangeOp> & { id: string; hlc: string; deviceId: string }): ChangeOp {
  return {
    seq: 1,
    entityType: 'task',
    entityId: 't1',
    op: 'update',
    patch: {},
    baseRev: 0,
    at: Date.now(),
    source: 'local',
    ...partial,
  } as ChangeOp;
}

function create(title: string, deviceId: string): ChangeOp {
  return op({
    id: 'c-' + deviceId,
    hlc: '0000000000001-000000',
    deviceId,
    op: 'create',
    patch: { title, listId: 'L1', completed: false, notes: '' },
  });
}

test('创建任务后字段可见，修订号为 1', () => {
  const { entity } = applyOp(null, create('写周报', 'A'));
  assert.equal((entity as unknown as { title: string }).title, '写周报');
  assert.equal(entity.rev, 1);
  assert.equal(entity.deleted, false);
});

test('并发修改同一字段：记冲突，按 HLC 决胜', () => {
  const created = create('原标题', 'A');
  const first = applyOp(null, created);

  // A 基于 rev1 改标题
  const opA = op({ id: 'a1', hlc: '0000000000010-000000', deviceId: 'A', baseRev: 1, patch: { title: 'A 的标题' } });
  const afterA = applyOp(first.entity, opA);

  // B 也基于 rev1 改标题（HLC 更晚）
  const opB = op({ id: 'b1', hlc: '0000000000020-000000', deviceId: 'B', baseRev: 1, patch: { title: 'B 的标题' } });
  const afterB = applyOp(afterA.entity, opB);

  assert.equal(afterB.conflicts.length, 1);
  assert.equal(afterB.conflicts[0].field, 'title');
  assert.equal((afterB.entity as unknown as { title: string }).title, 'B 的标题');
  assert.equal(afterB.conflicts[0].loser.value, 'A 的标题');
  assert.equal(afterB.conflicts[0].winner.value, 'B 的标题');
});

test('并发修改不同字段：各自生效，不产生冲突', () => {
  const created = create('任务', 'A');
  const r1 = applyOp(null, created);
  const r2 = applyOp(r1.entity, op({ id: 'a1', hlc: '0000000000010-000000', deviceId: 'A', baseRev: 1, patch: { notes: 'A 写的备注' } }));
  const r3 = applyOp(r2.entity, op({ id: 'b1', hlc: '0000000000020-000000', deviceId: 'B', baseRev: 1, patch: { dueDate: '2026-12-01' } }));

  assert.equal(r3.conflicts.length, 0);
  const e = r3.entity as unknown as { notes: string; dueDate: string };
  assert.equal(e.notes, 'A 写的备注');
  assert.equal(e.dueDate, '2026-12-01');
});

test('同设备乱序写入：以 HLC 较新者为准，不算冲突', () => {
  const r1 = applyOp(null, create('任务', 'A'));
  const newer = applyOp(r1.entity, op({ id: 'a2', hlc: '0000000000030-000000', deviceId: 'A', baseRev: 1, patch: { title: '新' } }));
  const older = applyOp(newer.entity, op({ id: 'a1', hlc: '0000000000025-000000', deviceId: 'A', baseRev: 1, patch: { title: '旧' } }));

  assert.equal(older.conflicts.length, 0);
  assert.equal((older.entity as unknown as { title: string }).title, '新');
});

test('删除是软删除：实体保留，deleted 标记为真', () => {
  const r1 = applyOp(null, create('待删除', 'A'));
  const r2 = applyOp(r1.entity, op({ id: 'd1', hlc: '0000000000040-000000', deviceId: 'A', op: 'delete', baseRev: 1 }));
  const e = r2.entity as Entity & { deleted: boolean; deletedAt?: number };
  assert.equal(e.deleted, true);
  assert.ok(e.deletedAt);
});

test('完成后再次应用同一操作不会改变结果（幂等由上层按 id 去重）', () => {
  const r1 = applyOp(null, create('任务', 'A'));
  const complete = op({ id: 'c1', hlc: '0000000000050-000000', deviceId: 'A', op: 'complete', baseRev: 1 });
  const r2 = applyOp(r1.entity, complete);
  const again = applyOp(r1.entity, complete);
  assert.deepEqual(
    { completed: (r2.entity as unknown as { completed: boolean }).completed },
    { completed: (again.entity as unknown as { completed: boolean }).completed },
  );
});

/** 并发判定走 HLC 比走修订号更可靠：修订号漂移时不能漏掉冲突 */
test('baseHlc 早于字段最新写入：即使修订号看不出来，也要记冲突', () => {
  const c = create('原始标题', 'A');
  const a = applyOp(null, c);
  const aWrite = applyOp(
    a.entity,
    op({ id: 'a1', hlc: '0000000000005-000000', deviceId: 'A', patch: { title: 'A 改的' }, baseRev: 1, baseHlc: c.hlc }),
  );

  // B 端基于旧状态修改，baseRev 被人为抬高（模拟两端修订号漂移）
  const bWrite = applyOp(
    aWrite.entity,
    op({
      id: 'b1',
      hlc: '0000000000009-000000',
      deviceId: 'B',
      patch: { title: 'B 改的' },
      baseRev: 99,
      baseHlc: '0000000000002-000000',
    }),
  );

  assert.equal(bWrite.conflicts.length, 1, '应判定为并发并留档');
  assert.equal((bWrite.entity as unknown as { title: string }).title, 'B 改的', 'HLC 较新者生效');
  assert.equal(bWrite.conflicts[0].loser.value, 'A 改的', '被覆盖的值要保留');
});

test('baseHlc 等于字段最新写入：属于正常接力，不记冲突', () => {
  const c = create('原始标题', 'A');
  const a = applyOp(null, c);
  const aWrite = applyOp(
    a.entity,
    op({ id: 'a1', hlc: '0000000000005-000000', deviceId: 'A', patch: { title: 'A 改的' }, baseRev: 1, baseHlc: c.hlc }),
  );
  const bWrite = applyOp(
    aWrite.entity,
    op({ id: 'b1', hlc: '0000000000009-000000', deviceId: 'B', patch: { title: 'B 改的' }, baseRev: 2, baseHlc: '0000000000005-000000' }),
  );

  assert.equal(bWrite.conflicts.length, 0);
  assert.equal((bWrite.entity as unknown as { title: string }).title, 'B 改的');
});

test('没有 baseHlc 的老日志：回退修订号判定，行为不变', () => {
  const c = create('原始标题', 'A');
  const a = applyOp(null, c);
  const aWrite = applyOp(
    a.entity,
    op({ id: 'a1', hlc: '0000000000005-000000', deviceId: 'A', patch: { title: 'A 改的' }, baseRev: 1 }),
  );
  const bWrite = applyOp(
    aWrite.entity,
    op({ id: 'b1', hlc: '0000000000009-000000', deviceId: 'B', patch: { title: 'B 改的' }, baseRev: 1 }),
  );
  assert.equal(bWrite.conflicts.length, 1);
});
