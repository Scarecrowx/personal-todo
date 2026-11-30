import { useState } from 'react';
import type { AppState } from '../core/store';
import { store } from '../core/store';
import type { Task } from '../core/types';
import { formatDue, isOverdue, useToday } from './hooks';
import { Icon } from './Icon';
import { toast } from './Toast';

interface Props {
  state: AppState;
  view: string;
  search: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

function viewMeta(state: AppState, view: string): { title: string; hint: string; listId?: string } {
  const listId = view.startsWith('list:') ? view.slice(5) : undefined;
  switch (view) {
    case 'myday':
      return { title: '我的一天', hint: '手动挑出今天要做的事，明天会自动清空并回流到原清单' };
    case 'planned':
      return { title: '计划中', hint: '所有带截止日期的任务，按时间从早到晚排列' };
    case 'all':
      return { title: '所有任务', hint: '全部任务（含已完成），按时间先后统一排列' };
    case 'starred':
      return { title: '已加星标', hint: '你标记为重要的任务' };
    case 'completed':
      return { title: '已完成', hint: '完成记录会永久保留，可随时查看或取消完成' };
    default: {
      const l = state.lists.find((x) => x.id === listId);
      return { title: l?.name || '清单', hint: l?.name ? '该清单下的任务' : '' , listId };
    }
  }
}

function priorityClass(p: number): string {
  return p === 3 ? 'p-high' : p === 2 ? 'p-mid' : p === 1 ? 'p-low' : '';
}

export function TaskList({ state, view, search, selectedId, onSelect }: Props) {
  const [draft, setDraft] = useState('');
  const today = useToday();
  const meta = viewMeta(state, view);

  const all = state.tasks.filter((t) => !t.deleted);
  const deleted = state.tasks.filter((t) => t.deleted);
  let tasks: Task[] = [];

  if (view === 'myday') tasks = all.filter((t) => t.myDayDate === today && !t.completed);
  else if (view === 'planned') tasks = all.filter((t) => !!t.dueDate && !t.completed);
  else if (view === 'starred') tasks = all.filter((t) => t.starred && !t.completed);
  else if (view === 'completed') tasks = all.filter((t) => t.completed);
  // 所有任务是「全量」视图：已完成与未完成一起展示，不再按完成状态过滤
  else if (view === 'all') tasks = all;
  else if (meta.listId) tasks = all.filter((t) => t.listId === meta.listId && !t.completed);

  if (search.trim()) {
    const q = search.trim().toLowerCase();
    tasks = tasks.filter(
      (t) => t.title.toLowerCase().includes(q) || (t.notes || '').toLowerCase().includes(q),
    );
  }

  tasks = tasks.slice().sort((a, b) => {
    if (view === 'completed') return (b.completedAt || 0) - (a.completedAt || 0);
    // 其余视图（含「所有任务」）统一按时间字段升序：有截止日期的按日期从早到晚，
    // 没有日期的排在后面，再按优先级与创建顺序兜底。已完成任务与未完成任务
    // 走的是同一条规则，不会再被隐式地分到末尾。
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
    if (!!a.dueDate !== !!b.dueDate) return a.dueDate ? -1 : 1;
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.sortKey - b.sortKey;
  });

  const canAdd = view !== 'completed' && (view === 'all' || view === 'myday' || !!meta.listId);

  async function add() {
    const title = draft.trim();
    if (!title) return;
    try {
      await store.createTask({
        title,
        listId: meta.listId || store.inboxListId,
        myDayDate: view === 'myday' ? today : null,
      });
      setDraft('');
    } catch (e) {
      toast('创建失败：' + (e instanceof Error ? e.message : String(e)), 'error');
    }
  }

  return (
    <section className="main">
      <header className="main-head">
        <div>
          <h1 className="main-title">{meta.title}</h1>
          <p className="main-hint">
            {meta.hint}
            {tasks.length > 0 && <span className="count-badge">{tasks.length}</span>}
          </p>
        </div>
      </header>

      {canAdd && (
        <div className="quick-add">
          <Icon name="plus" size={18} />
          <input
            value={draft}
            placeholder="添加任务后按回车…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
          />
        </div>
      )}

      <div className="task-scroll">
        {tasks.length === 0 && (
          <div className="empty">
            <div className="empty-title">{search ? '没有匹配的任务' : '这里还空着'}</div>
            <div className="empty-hint">
              {search ? '换个关键词试试' : canAdd ? '在上方输入框写下第一件事' : '去别的视图看看'}
            </div>
          </div>
        )}

        {tasks.map((t) => {
          const list = state.lists.find((l) => l.id === t.listId);
          const overdue = isOverdue(t.dueDate, t.dueTime, t.completed);
          return (
            <div
              key={t.id}
              className={`task-row ${selectedId === t.id ? 'selected' : ''} ${t.completed ? 'done' : ''}`}
              onClick={() => onSelect(t.id)}
              draggable
              title="按住拖动到左侧清单，可直接移动到别的清单"
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', t.id);
                e.dataTransfer.effectAllowed = 'move';
                document.body.classList.add('dragging-task');
              }}
              onDragEnd={() => document.body.classList.remove('dragging-task')}
            >
              <button
                className={`checkbox ${t.completed ? 'checked' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  store.toggleTask(t.id);
                }}
                aria-label={t.completed ? '取消完成' : '完成'}
              >
                {t.completed && <Icon name="check" size={13} />}
              </button>

              <div className="task-body">
                <div className="task-title">{t.title}</div>
                <div className="task-meta">
                  {t.dueDate && (
                    <span className={`chip ${overdue ? 'chip-overdue' : ''}`}>
                      <Icon name="calendar" size={12} />
                      {formatDue(t.dueDate, t.dueTime)}
                    </span>
                  )}
                  {list && (
                    <span className="chip chip-list">
                      <span className="dot" style={{ background: list.color }} />
                      {list.name}
                    </span>
                  )}
                  {t.steps.length > 0 && (
                    <span className="chip">
                      <Icon name="check" size={12} />
                      {t.steps.filter((s) => s.done).length}/{t.steps.length}
                    </span>
                  )}
                  {t.priority > 0 && (
                    <span className={`chip ${priorityClass(t.priority)}`}>
                      <Icon name="flag" size={12} />
                      {t.priority === 3 ? '高' : t.priority === 2 ? '中' : '低'}
                    </span>
                  )}
                </div>
              </div>

              <button
                className={`star-btn ${t.starred ? 'on' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  store.toggleStar(t.id);
                }}
                aria-label="星标"
              >
                <Icon name="star" size={16} />
              </button>
            </div>
          );
        })}

        {view === 'all' && deleted.length > 0 && (
          <div className="recycle">
            <div className="recycle-head">
              <Icon name="trash" size={14} />
              回收站 · {deleted.length} 项（数据仍在本地，可恢复）
            </div>
            {deleted.map((t) => (
              <div key={t.id} className="recycle-row">
                <span className="recycle-title">{t.title || '（无标题）'}</span>
                <button
                  className="btn btn-tiny"
                  onClick={async () => {
                    await store.restoreTask(t.id);
                    toast('已恢复', 'success');
                  }}
                >
                  恢复
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
