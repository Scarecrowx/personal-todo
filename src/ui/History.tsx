import { useEffect, useState } from 'react';
import { store } from '../core/store';
import type { ChangeOp, EntityType } from '../core/types';
import { OP_LABEL, fieldLabel } from '../core/types';
import { formatTime } from './hooks';
import { Icon } from './Icon';

interface Props {
  entityType: EntityType;
  entityId: string;
  title: string;
  onClose: () => void;
}

interface Entry {
  op: ChangeOp;
  changes: { field: string; from: string; to: string }[];
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '空';
  if (typeof v === 'boolean') return v ? '是' : '否';
  if (Array.isArray(v)) return `${v.length} 项`;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** 创建记录只展示有信息量的字段，避免把内部排序键、默认值全部铺开 */
const CREATE_KEEP = ['title', 'notes', 'listId', 'dueDate', 'dueTime', 'priority', 'myDayDate'];

function humanize(field: string, value: unknown): string {
  const st = store.state;
  if (field === 'listId') return st.lists.find((l) => l.id === value)?.name || show(value);
  if (field === 'groupId') return st.groups.find((g) => g.id === value)?.name || show(value);
  if (field === 'priority') return ['无', '低', '中', '高'][Number(value)] || show(value);
  return show(value);
}

const SOURCE_LABEL: Record<string, string> = {
  local: '本机',
  webdav: '坚果云',
  lan: '局域网',
  import: '导入',
};

export function HistoryPanel({ entityType, entityId, title, onClose }: Props) {
  const [entries, setEntries] = useState<Entry[] | null>(null);

  useEffect(() => {
    let alive = true;
    store.history(entityType, entityId).then((ops) => {
      if (!alive) return;
      const asc = ops.slice().reverse();
      const shadow: Record<string, unknown> = {};
      const out: Entry[] = asc.map((op) => {
        const changes: Entry['changes'] = [];
        const fields = op.op === 'create' ? Object.keys(op.patch || {}).filter((f) => CREATE_KEEP.includes(f)) : Object.keys(op.patch || {});
        fields.forEach((f) => {
          const to = humanize(f, op.patch[f]);
          if (op.op === 'create' && to === '空') {
            shadow[f] = op.patch[f];
            return;
          }
          const from = humanize(f, shadow[f]);
          if (from !== to) changes.push({ field: f, from, to });
          shadow[f] = op.patch[f];
        });
        return { op, changes };
      });
      setEntries(out.reverse());
    });
    return () => {
      alive = false;
    };
  }, [entityType, entityId]);

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal modal-narrow" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div>
            <h2>修改记录</h2>
            <p className="modal-sub">{title} · 每一次改动都留有记录，不可覆盖删除</p>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="modal-body">
          {entries === null && <div className="empty-hint">加载中…</div>}
          {entries && entries.length === 0 && <div className="empty-hint">暂无记录</div>}
          <ol className="timeline">
            {(entries || []).map((e) => (
              <li key={e.op.id} className="timeline-item">
                <span className="timeline-dot" />
                <div className="timeline-body">
                  <div className="timeline-head">
                    <span className="timeline-op">{OP_LABEL[e.op.op] || e.op.op}</span>
                    <span className="timeline-note">{e.op.note || ''}</span>
                    <span className={`badge badge-${e.op.source}`}>{SOURCE_LABEL[e.op.source] || e.op.source}</span>
                  </div>
                  {e.changes.length > 0 && (
                    <ul className="timeline-diff">
                      {e.changes.map((c) => (
                        <li key={c.field}>
                          <span className="diff-field">{fieldLabel(c.field)}</span>
                          <span className="diff-from">{c.from}</span>
                          <span className="diff-arrow">→</span>
                          <span className="diff-to">{c.to}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="timeline-time">
                    {formatTime(e.op.at)} · {e.op.deviceId.slice(0, 12)} · 修订 #{e.op.baseRev + 1}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
