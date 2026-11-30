import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppState } from '../core/store';
import { store, today } from '../core/store';
import type { Step, Task } from '../core/types';
import { DatePicker } from './DatePicker';
import { TimePicker } from './TimePicker';
import { formatDue, isOverdue } from './hooks';
import { Icon } from './Icon';
import { toast } from './Toast';

interface Props {
  task: Task;
  state: AppState;
  onClose: () => void;
  onShowHistory: () => void;
}

export function TaskDetail({ task, state, onClose, onShowHistory }: Props) {
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.notes);
  const [stepDraft, setStepDraft] = useState('');
  /** 正在编辑、尚未提交的步骤文本：id → 草稿（不落库，避免每敲一个字写一条日志） */
  const [stepEdit, setStepEdit] = useState<Record<string, string>>({});

  useEffect(() => {
    setTitle(task.title);
    setNotes(task.notes);
    setStepEdit({});
    setStepDraft('');
  }, [task.id]);

  const list = state.lists.find((l) => l.id === task.listId);
  const inMyDay = task.myDayDate === today();
  const overdue = isOverdue(task.dueDate, task.dueTime, task.completed);

  const steps = useMemo(() => task.steps || [], [task.steps]);

  const titleDirty = title.trim() !== task.title && title.trim() !== '';
  const notesDirty = notes !== task.notes;

  /** 有改动但还没提交的步骤（草稿与原文不同才算） */
  const dirtySteps = useMemo(
    () => steps.filter((s) => stepEdit[s.id] !== undefined && stepEdit[s.id] !== s.text),
    [steps, stepEdit],
  );

  /** 未保存内容的描述：底部保存条上直接说清楚改了什么 */
  const dirtyLabels: string[] = [];
  if (titleDirty) dirtyLabels.push('标题');
  if (notesDirty) dirtyLabels.push('备注');
  if (dirtySteps.length) dirtyLabels.push(`${dirtySteps.length} 处步骤`);
  // 步骤输入框里打了字还没确认，也算未保存：否则点了别处这段字就没了
  if (stepDraft.trim()) dirtyLabels.push('新步骤');
  const anyDirty = dirtyLabels.length > 0;

  /**
   * 软键盘遮挡的高度。手机上光有 Ctrl+Enter 没用（语音输入没有回车键），
   * 底部固定的保存条要抬到键盘上方才点得到。
   */
  const [kb, setKb] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      const hidden = window.innerHeight - vv.height - vv.offsetTop;
      setKb(hidden > 90 ? Math.round(hidden) : 0);
    };
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    sync();
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, []);

  async function commit(patch: Partial<Task>, note: string) {
    try {
      await store.updateTask(task.id, patch, note);
    } catch (e) {
      toast('保存失败：' + (e instanceof Error ? e.message : String(e)), 'error');
    }
  }

  /** 把标题 / 备注 / 步骤草稿合成一次补丁 + 一条说明，点「保存」和离开时自动存都用它 */
  function buildPatch(): { patch: Partial<Task>; note: string } | null {
    const patch: Partial<Task> = {};
    const parts: string[] = [];

    const t = title.trim();
    if (t && t !== task.title) {
      patch.title = t;
      parts.push(`修改标题「${task.title}」→「${t}」`);
    }
    if (notes !== task.notes) {
      patch.notes = notes;
      parts.push('修改备注');
    }

    const editedIds = new Set(dirtySteps.map((x) => x.id));
    const newText = stepDraft.trim();
    if (editedIds.size || newText) {
      let next = steps.map((x) =>
        editedIds.has(x.id) ? { ...x, text: stepEdit[x.id].trim() || x.text } : x,
      );
      if (newText) {
        next = [...next, { id: Math.random().toString(36).slice(2, 10), text: newText, done: false }];
      }
      patch.steps = next;
      if (editedIds.size === 1) {
        const one = dirtySteps[0];
        parts.push(`修改步骤「${one.text}」→「${stepEdit[one.id].trim()}」`);
      } else if (editedIds.size > 1) {
        parts.push(`修改 ${editedIds.size} 处步骤`);
      }
      if (newText) parts.push(`添加步骤「${newText}」`);
    }

    return Object.keys(patch).length ? { patch, note: parts.join('；') } : null;
  }

  async function commitTitle() {
    const v = title.trim();
    if (!v) {
      setTitle(task.title);
      return;
    }
    if (v === task.title) return;
    await commit({ title: v }, `修改标题「${task.title}」→「${v}」`);
  }

  async function commitNotes() {
    if (notes === task.notes) return;
    await commit({ notes }, '修改备注');
  }

  /**
   * 离开这个任务（切到别的任务、关闭面板）时，把还没点「保存」的草稿落库。
   * 编辑过程中不再靠失焦自动提交 —— 那样保存条一闪就没了，用户根本点不到，
   * 「确认」也成了摆设；改成离开时兜底，既不丢内容，也不会偷偷写。
   */
  const flushRef = useRef<() => void>(() => {});
  // 每次提交后再更新：渲染中直接写 ref 在并发渲染下可能写入一份没上屏的草稿
  useEffect(() => {
    flushRef.current = () => {
      if (task.deleted) return;
      const built = buildPatch();
      if (built) void store.updateTask(task.id, built.patch, built.note);
    };
  });
  useEffect(() => () => flushRef.current(), []);

  async function commitSteps(next: Step[], note: string) {
    await commit({ steps: next }, note);
  }

  async function addStep() {
    const text = stepDraft.trim();
    if (!text) return;
    await commitSteps(
      [...steps, { id: Math.random().toString(36).slice(2, 10), text, done: false }],
      `添加步骤「${text}」`,
    );
    setStepDraft('');
  }

  function saveStep(s: Step) {
    const draft = stepEdit[s.id];
    if (draft === undefined) return;
    const text = draft.trim();
    const rest = { ...stepEdit };
    delete rest[s.id];
    setStepEdit(rest);
    if (!text) return; // 空内容就当没改，保留原文
    if (text === s.text) return;
    void commitSteps(
      steps.map((x) => (x.id === s.id ? { ...x, text } : x)),
      `修改步骤「${s.text}」→「${text}」`,
    );
  }

  function revertStep(s: Step) {
    const rest = { ...stepEdit };
    delete rest[s.id];
    setStepEdit(rest);
  }

  function toggleStep(s: Step) {
    void commitSteps(
      steps.map((x) => (x.id === s.id ? { ...x, done: !x.done } : x)),
      s.done ? `取消完成步骤「${s.text}」` : `完成步骤「${s.text}」`,
    );
  }

  /** 保存条上的「保存」：标题、备注、步骤草稿、还没确认的新步骤一次提交成一条操作 */
  async function saveAll() {
    const built = buildPatch();
    if (!built) return;
    await commit(built.patch, built.note);
    setTitle(title.trim() || task.title);
    setStepEdit({});
    setStepDraft('');
  }

  /** 保存条上的「撤销」：全部还原到已保存的状态 */
  function revertAll() {
    if (titleDirty) setTitle(task.title);
    if (notesDirty) setNotes(task.notes);
    if (dirtySteps.length) setStepEdit({});
    if (stepDraft.trim()) setStepDraft('');
  }

  function removeStep(s: Step) {
    void commitSteps(
      steps.filter((x) => x.id !== s.id),
      `删除步骤「${s.text}」`,
    );
  }

  return (
    <aside className={`detail ${anyDirty ? 'has-notes-bar' : ''}`}>
      <div className="detail-head">
        <div className="detail-head-left">
          <button
            className={`checkbox ${task.completed ? 'checked' : ''}`}
            onClick={() => store.toggleTask(task.id)}
            aria-label="完成"
          >
            {task.completed && <Icon name="check" size={13} />}
          </button>
          <span className="detail-status">
            {task.completed ? `已完成 ${formatDue(new Date(task.completedAt || 0).toISOString().slice(0, 10))}` : '进行中'}
          </span>
        </div>
        <div className="detail-head-right">
          <button className="icon-btn" title="修改记录" onClick={onShowHistory}>
            <Icon name="history" size={16} />
          </button>
          <button className="icon-btn" title="关闭" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>

      <div className="detail-scroll">
        <div className={`title-block ${titleDirty ? 'dirty' : ''}`}>
          {titleDirty && <span className="edit-pill title-pill">未保存</span>}
          <textarea
            className="title-input"
            value={title}
            rows={2}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              // Enter 换行，Ctrl/⌘+Enter 保存；Esc 还原
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void commitTitle();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setTitle(task.title);
                e.currentTarget.blur();
              }
            }}
            placeholder="任务标题"
          />
        </div>

        <div className="field-row">
          <Icon name="sun" size={16} />
          <span className="field-label">我的一天</span>
          <button
            className={`switch ${inMyDay ? 'on' : ''}`}
            onClick={() => (inMyDay ? store.removeFromMyDay(task.id) : store.addToMyDay(task.id))}
          >
            <span />
          </button>
        </div>

        <div className="field-row">
          <Icon name="star" size={16} />
          <span className="field-label">星标</span>
          <button
            className={`switch ${task.starred ? 'on' : ''}`}
            onClick={() => store.toggleStar(task.id)}
          >
            <span />
          </button>
        </div>

        <div className="field-row date-row">
          <Icon name="calendar" size={16} />
          <span className="field-label">截止日期</span>
          <div className="field-control">
            <DatePicker
              value={task.dueDate ?? null}
              overdue={overdue}
              onChange={(v) => void commit({ dueDate: v }, v ? `设置截止日期 ${v}` : '清除截止日期')}
            />
            <TimePicker
              value={task.dueTime ?? null}
              onChange={(v) => void commit({ dueTime: v }, v ? `设置截止时间 ${v}` : '清除截止时间')}
            />
          </div>
        </div>

        <div className="field-row">
          <Icon name="flag" size={16} />
          <span className="field-label">优先级</span>
          <div className="segmented">
            {[
              { v: 0, t: '无' },
              { v: 1, t: '低' },
              { v: 2, t: '中' },
              { v: 3, t: '高' },
            ].map((o) => (
              <button
                key={o.v}
                className={task.priority === o.v ? 'seg active' : 'seg'}
                onClick={() => void commit({ priority: o.v as Task['priority'] }, '修改优先级')}
              >
                {o.t}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row">
          <Icon name="list" size={16} />
          <span className="field-label">清单</span>
          <select
            className="input"
            value={task.listId}
            onChange={(e) => void commit({ listId: e.target.value }, '移动到其他清单')}
          >
            {state.lists
              .filter((l) => !l.deleted)
              .map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
          </select>
        </div>

        <div className="steps-block">
          <div className="steps-head">
            <Icon name="check" size={16} />
            <span>步骤</span>
            <span className="steps-count">
              {steps.filter((s) => s.done).length}/{steps.length}
            </span>
          </div>
          {steps.map((s) => {
            const draft = stepEdit[s.id];
            const dirty = draft !== undefined && draft !== s.text;
            return (
              <div key={s.id} className="step-row">
                <button
                  className={`checkbox small ${s.done ? 'checked' : ''}`}
                  onClick={() => toggleStep(s)}
                  aria-label={s.done ? '取消完成' : '完成'}
                >
                  {s.done && <Icon name="check" size={11} />}
                </button>
                <input
                  className={`step-input ${s.done ? 'done' : ''} ${dirty ? 'dirty' : ''}`}
                  value={draft ?? s.text}
                  onChange={(e) => setStepEdit({ ...stepEdit, [s.id]: e.target.value })}
                  onBlur={() => saveStep(s)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      saveStep(s);
                      e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                      revertStep(s);
                      e.currentTarget.blur();
                    }
                  }}
                />
                {dirty && (
                  <>
                    <button
                      className="icon-btn step-ok"
                      title="保存这一步（Enter）"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => saveStep(s)}
                    >
                      <Icon name="check" size={13} />
                    </button>
                    <button
                      className="icon-btn"
                      title="撤销这一步的修改（Esc）"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => revertStep(s)}
                    >
                      <Icon name="undo" size={13} />
                    </button>
                  </>
                )}
                <button className="icon-btn" title="删除这一步" onClick={() => removeStep(s)}>
                  <Icon name="close" size={13} />
                </button>
              </div>
            );
          })}

          <div className={`step-add ${stepDraft.trim() ? 'ready' : ''}`}>
            <Icon name="plus" size={14} />
            <input
              value={stepDraft}
              placeholder="添加步骤，回车或点 ✓ 确认"
              onChange={(e) => setStepDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void addStep();
                } else if (e.key === 'Escape') {
                  setStepDraft('');
                }
              }}
            />
            <button
              className="btn btn-tiny step-confirm"
              disabled={!stepDraft.trim()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void addStep()}
              title="确认添加这一步"
            >
              <Icon name="check" size={12} />
              确认
            </button>
          </div>
        </div>

        <div className={`notes-block ${notesDirty ? 'dirty' : ''}`}>
          <div className="notes-head">
            <Icon name="list" size={15} />
            <span>备注</span>
            {notesDirty && <span className="edit-pill">未保存</span>}
          </div>
          <div className={`notes-editor ${anyDirty ? 'dirty' : ''}`}>
            <textarea
              className="notes-input"
              rows={5}
              placeholder="补充说明、链接、上下文…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void saveAll();
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  setNotes(task.notes);
                  e.currentTarget.blur();
                }
              }}
            />
            {/* 确认条就贴在备注框里：按钮永远在正在写的这块内容下面 */}
            {anyDirty && (
              <div
                className="notes-bar"
                style={kb ? { bottom: kb + 10 } : undefined}
                role="region"
                aria-label="保存修改"
              >
                <span className="notes-bar-dot" />
                <span className="notes-bar-text">
                  <b>{dirtyLabels.join('、')}</b> 未保存
                </span>
                <button
                  className="btn btn-tiny"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={revertAll}
                >
                  <Icon name="undo" size={12} />
                  撤销
                </button>
                <button
                  className="btn btn-tiny btn-primary"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void saveAll()}
                >
                  <Icon name="check" size={12} />
                  保存
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="detail-meta">
          <div>
            清单：{list?.name || '未知'} · 修订 {task.rev} 版
          </div>
          <div>创建于 {formatDue(new Date(task.createdAt).toISOString().slice(0, 10))}</div>
        </div>
      </div>

      <div className="detail-foot">
        {task.deleted ? (
          <button className="btn" onClick={() => store.restoreTask(task.id)}>
            从回收站恢复
          </button>
        ) : (
          <button
            className="btn btn-danger-ghost"
            onClick={() => {
              store.deleteTask(task.id);
              onClose();
              toast('已移入回收站，可在「所有任务」底部找回', 'info');
            }}
          >
            <Icon name="trash" size={15} />
            移入回收站
          </button>
        )}
      </div>
    </aside>
  );
}
