import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AppState } from '../core/store';
import { store } from '../core/store';
import type { TaskList } from '../core/types';
import { Icon } from './Icon';
import { ProfileMenu } from './ProfileMenu';
import { toast } from './Toast';

interface Props {
  state: AppState;
  view: string;
  onChange: (view: string) => void;
  onOpenAccount: () => void;
  onOpenSettings: () => void;
  onNewList: (groupId: string | null) => void;
  onNewGroup: () => void;
  /** 双击清单 / 分组名 → 重命名 */
  onRenameList: (list: TaskList) => void;
  onRenameGroup: (group: { id: string; name: string }) => void;
  onCollapse: () => void;
  /** 把「不遮挡标题所需的最小宽度」上报给外层，用于限制拖拽调宽的下限 */
  onMinWidth?: (px: number) => void;
}

const SMART_VIEWS = [
  { key: 'myday', label: '我的一天', icon: 'sun' },
  { key: 'planned', label: '计划中', icon: 'calendar' },
  { key: 'all', label: '所有任务', icon: 'list' },
  { key: 'starred', label: '已加星标', icon: 'star' },
  { key: 'completed', label: '已完成', icon: 'check-circle' },
];

/**
 * 长按多久进入拖拽（毫秒）。
 * 340ms 会让人觉得「按了半天没反应」，180ms 已足够压住点击/滚动误触，
 * 同时按下就会立刻出现按压态，手感上不会觉得卡。
 */
const HOLD_MS = 180;
/** 长按期间允许的手抖位移；超过就当作滚动/点击，放弃拖拽 */
const HOLD_SLOP = 10;

type DragKind = 'list' | 'group';

interface DragState {
  kind: DragKind;
  id: string;
  /** 拖拽跟随光标的小标签上显示的文字（真实名称，比「清单」更直观） */
  name: string;
  /** 清单的颜色，浮标上的圆点跟着走 */
  color?: string;
}

type Hint =
  | { kind: 'list'; groupId: string | null; index: number }
  | { kind: 'group'; index: number };

export function Sidebar({
  state,
  view,
  onChange,
  onOpenAccount,
  onOpenSettings,
  onNewList,
  onNewGroup,
  onRenameList,
  onRenameGroup,
  onCollapse,
  onMinWidth,
}: Props) {
  const today = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const todayKey = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;

  const alive = state.tasks.filter((t) => !t.deleted);
  const counts: Record<string, number> = {
    myday: alive.filter((t) => t.myDayDate === todayKey && !t.completed).length,
    planned: alive.filter((t) => t.dueDate && !t.completed).length,
    all: alive.length,
    starred: alive.filter((t) => t.starred && !t.completed).length,
    completed: state.tasks.filter((t) => t.completed && !t.deleted).length,
  };

  const lists = state.lists.filter((l) => !l.deleted).slice().sort((a, b) => a.sortKey - b.sortKey);
  const groups = state.groups.filter((g) => !g.deleted).slice().sort((a, b) => a.sortKey - b.sortKey);
  const ungrouped = lists.filter((l) => !l.groupId || !groups.some((g) => g.id === l.groupId));

  const syncDot =
    state.sync.phase === 'ok' ? 'ok' : state.sync.phase === 'error' ? 'err' : state.sync.phase === 'syncing' ? 'busy' : '';

  // ---------- 长按拖拽 ----------
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hint, setHint] = useState<Hint | null>(null);
  const [taskOver, setTaskOver] = useState<string | null>(null);
  /** 按住但还没到时长：给出即时按压态，避免「按下去没反应」的手感 */
  const [pressing, setPressing] = useState<string | null>(null);
  /** 拖拽中跟随指针的浮标位置 */
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  /** 按下时做了指针捕获的元素，拖完要记得释放，否则后续事件都被它吞掉 */
  const captureRef = useRef<{ el: HTMLElement; id: number } | null>(null);
  /** 拖拽结束后的短暂时间窗，用来吃掉随之而来的 click，避免拖完顺手切了视图 */
  const suppressClick = useRef(0);
  const hintRef = useRef<Hint | null>(null);
  const navRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  function releaseCapture() {
    const c = captureRef.current;
    captureRef.current = null;
    if (!c) return;
    try {
      c.el.releasePointerCapture(c.id);
    } catch {
      /* 指针已释放，忽略 */
    }
  }

  function clearPress() {
    if (press.current) {
      window.clearTimeout(press.current.timer);
      press.current = null;
    }
    releaseCapture();
    setPressing(null);
  }

  function startPress(e: React.PointerEvent, kind: DragKind, id: string, name: string, color?: string) {
    // 鼠标只认左键；分组标题里的加号等「按钮内部」不参与拖拽（清单行本身就是按钮，要放行）
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const innerBtn = (e.target as HTMLElement).closest('button');
    if (innerBtn && innerBtn !== (e.currentTarget as HTMLElement)) return;
    clearPress();
    const x0 = e.clientX;
    const y0 = e.clientY;
    // 捕获指针：手一抖滑出这一行也能收到 pointermove / pointerup，
    // 不会出现「按着按着滑走了，结果定时器还把它拖起来」的失控
    try {
      const el = e.currentTarget as HTMLElement;
      el.setPointerCapture(e.pointerId);
      captureRef.current = { el, id: e.pointerId };
    } catch {
      captureRef.current = null;
    }
    setPressing(id);
    const timer = window.setTimeout(() => {
      press.current = null;
      suppressClick.current = Date.now() + 400;
      setPressing(null);
      setDrag({ kind, id, name, color });
      setGhost({ x: x0, y: y0 });
    }, HOLD_MS);
    press.current = { timer, x: x0, y: y0 };
  }

  function movePress(e: React.PointerEvent) {
    const pr = press.current;
    if (!pr) return;
    // 按住后先滑动视为滚动/点击意图，取消长按
    if (Math.abs(e.clientX - pr.x) > HOLD_SLOP || Math.abs(e.clientY - pr.y) > HOLD_SLOP) clearPress();
  }

  /** 拖到侧栏上下边缘时自动滚动，方便把清单拖进屏幕外的分组 */
  function autoScroll(y: number) {
    const navEl = navRef.current;
    if (!navEl) return;
    const r = navEl.getBoundingClientRect();
    const edge = 34;
    if (y < r.top + edge) navEl.scrollTop -= 12;
    else if (y > r.bottom - edge) navEl.scrollTop += 12;
  }

  useEffect(() => {
    if (!drag) return;
    document.body.classList.add('reordering');

    const onMove = (e: PointerEvent) => {
      e.preventDefault();
      setGhost({ x: e.clientX, y: e.clientY });
      autoScroll(e.clientY);
      const h = computeHint(e.clientY, drag);
      hintRef.current = h;
      setHint(h);
    };
    const endDrag = () => {
      hintRef.current = null;
      setHint(null);
      setDrag(null);
      setGhost(null);
      releaseCapture();
      suppressClick.current = Date.now() + 320;
    };
    const onUp = () => {
      const h = hintRef.current;
      endDrag();
      if (h) commitDrop(drag, h);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') endDrag();
    };

    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('reordering');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('keydown', onKey);
    };
    // computeHint / commitDrop 通过 ref 取最新状态，依赖只留 drag
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag]);

  // ---------- 最小宽度：按当前标题长度量出来，避免调窄后标题被截断 ----------
  const labelsKey = [...state.lists.map((l) => l.name), ...state.groups.map((g) => g.name), state.lists.length]
    .join('|');
  useEffect(() => {
    const cb = onMinWidth;
    const navEl = navRef.current;
    if (!cb || !navEl) return;
    const sidebar = navEl.closest('.sidebar') as HTMLElement | null;

    const canvas = document.createElement('canvas').getContext('2d');
    if (!canvas) return;
    const widthOf = (text: string, font: string) => {
      canvas.font = font;
      return canvas.measureText(text).width;
    };

    // 行内固定开销 = 行宽 - 标题可用宽（图标、间距、计数、内边距都在里面）
    const rows = Array.from(navEl.querySelectorAll<HTMLElement>('.nav-item'));
    let chrome = 88;
    let labelFont = '';
    for (const row of rows) {
      const label = row.querySelector<HTMLElement>('.nav-label');
      if (!label) continue;
      const rw = row.getBoundingClientRect().width;
      const lw = label.getBoundingClientRect().width;
      if (rw > 0) chrome = Math.max(chrome, rw - lw);
      if (!labelFont) {
        const cs = getComputedStyle(label);
        labelFont = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      }
    }
    if (!labelFont) labelFont = '400 13.5px "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

    const texts = [
      ...SMART_VIEWS.map((v) => v.label),
      ...state.lists.filter((l) => !l.deleted).map((l) => l.name),
      ...state.groups.filter((g) => !g.deleted).map((g) => g.name),
      '新建清单',
      '同步状态',
      '已同步',
    ];
    let textW = 0;
    for (const t of texts) textW = Math.max(textW, widthOf(t, labelFont));
    // 分组标题是 600 字重，比正文再宽一点
    const groupFont = labelFont.replace(/^\d+/, '600');
    for (const g of state.groups.filter((x) => !x.deleted)) {
      textW = Math.max(textW, widthOf(g.name, groupFont));
    }

    const sbStyle = sidebar ? getComputedStyle(sidebar) : null;
    const sbPad = sbStyle
      ? parseFloat(sbStyle.paddingLeft) + parseFloat(sbStyle.paddingRight) + 2
      : 22;

    // 顶部品牌区：只保证「ToDo」不被挤掉；副标题是提示文案，窄了就省略号
    let brandNeed = 0;
    const brandName = sidebar?.querySelector<HTMLElement>('.brand-name');
    const brandText = sidebar?.querySelector<HTMLElement>('.brand-text');
    const brand = sidebar?.querySelector<HTMLElement>('.brand');
    if (brandName && brandText && brand) {
      const nameCs = getComputedStyle(brandName);
      const nameW = widthOf(brandName.textContent || '', `${nameCs.fontWeight} ${nameCs.fontSize} ${nameCs.fontFamily}`);
      const brandChrome = brand.getBoundingClientRect().width - brandText.getBoundingClientRect().width;
      brandNeed = nameW + Math.max(0, brandChrome);
    }

    const need = Math.ceil(Math.max(textW + chrome + sbPad + 10, brandNeed + sbPad));
    cb(Math.max(170, Math.min(470, need)));
  }, [labelsKey, onMinWidth, state.lists, state.groups]);

  /** 用真实 DOM 位置算落点：离哪一行最近，就插在它前面还是后面 */
  function computeHint(y: number, d: DragState): Hint | null {
    if (d.kind === 'list') {
      const zones = Array.from(document.querySelectorAll<HTMLElement>('.sidebar .list-zone'));
      let best: { h: Hint; dist: number } | null = null;
      for (const zone of zones) {
        const raw = zone.dataset.groupId || '__root__';
        const groupId = raw === '__root__' ? null : raw;
        const rows = Array.from(zone.querySelectorAll<HTMLElement>('[data-list-id]')).filter(
          (el) => el.dataset.listId !== d.id,
        );
        if (rows.length === 0) {
          const r = zone.getBoundingClientRect();
          const dist = Math.abs(y - (r.top + r.bottom) / 2);
          if (!best || dist < best.dist) best = { h: { kind: 'list', groupId, index: 0 }, dist };
          continue;
        }
        for (let i = 0; i < rows.length; i += 1) {
          const r = rows[i].getBoundingClientRect();
          const mid = r.top + r.height / 2;
          const dist = Math.abs(y - mid);
          if (!best || dist < best.dist) {
            best = { h: { kind: 'list', groupId, index: y < mid ? i : i + 1 }, dist };
          }
        }
      }
      return best?.h ?? null;
    }

    const blocks = Array.from(document.querySelectorAll<HTMLElement>('.sidebar [data-group-block]')).filter(
      (el) => el.dataset.groupBlock !== d.id,
    );
    let best: { h: Hint; dist: number } | null = null;
    for (let i = 0; i < blocks.length; i += 1) {
      const r = blocks[i].getBoundingClientRect();
      const mid = r.top + r.height / 2;
      const dist = Math.abs(y - mid);
      if (!best || dist < best.dist) best = { h: { kind: 'group', index: y < mid ? i : i + 1 }, dist };
    }
    return best?.h ?? null;
  }

  function commitDrop(d: DragState, h: Hint) {
    const st = stateRef.current;
    if (d.kind === 'list' && h.kind === 'list') {
      const groupExists = (gid: string | null) => !!gid && st.groups.some((g) => g.id === gid);
      const currentGroup = (l: TaskList) => (groupExists(l.groupId) ? l.groupId : null) as string | null;
      const ids = st.lists
        .filter((l) => !l.deleted && currentGroup(l) === h.groupId && l.id !== d.id)
        .sort((a, b) => a.sortKey - b.sortKey)
        .map((l) => l.id);
      ids.splice(Math.min(h.index, ids.length), 0, d.id);
      store
        .moveList(d.id, h.groupId, ids)
        .then(() => {
          const name = h.groupId ? st.groups.find((g) => g.id === h.groupId)?.name : null;
          toast(name ? `已移动到分组「${name}」` : '已移动到清单根目录', 'success');
        })
        .catch((e) => toast('调整顺序失败：' + (e instanceof Error ? e.message : String(e)), 'error'));
    } else if (d.kind === 'group' && h.kind === 'group') {
      const ids = st.groups
        .filter((g) => !g.deleted && g.id !== d.id)
        .sort((a, b) => a.sortKey - b.sortKey)
        .map((g) => g.id);
      ids.splice(Math.min(h.index, ids.length), 0, d.id);
      store
        .moveGroup(d.id, ids)
        .catch((e) => toast('调整分组顺序失败：' + (e instanceof Error ? e.message : String(e)), 'error'));
    }
  }

  /** 把任务从列表拖到侧栏某个清单上 = 跨清单移动 */
  async function moveTaskToList(taskId: string, listId: string, listName: string) {
    const t = state.tasks.find((x) => x.id === taskId);
    setTaskOver(null);
    if (!t || t.listId === listId) return;
    try {
      await store.updateTask(taskId, { listId }, `移动到清单「${listName}」`);
      toast(`已移动到「${listName}」`, 'success');
    } catch (e) {
      toast('移动失败：' + (e instanceof Error ? e.message : String(e)), 'error');
    }
  }

  const renderList = (l: TaskList, groupId: string | null, index: number, total: number) => {
    const count = alive.filter((t) => t.listId === l.id && !t.completed).length;
    const isSource = drag?.kind === 'list' && drag.id === l.id;
    const before = hint?.kind === 'list' && hint.groupId === groupId && hint.index === index;
    const after = hint?.kind === 'list' && hint.groupId === groupId && hint.index === total && index === total - 1;
    return (
      <button
        key={l.id}
        data-list-id={l.id}
        className={[
          'nav-item',
          'nav-sub',
          view === 'list:' + l.id ? 'active' : '',
          isSource ? 'dragging' : '',
          pressing === l.id ? 'pressing' : '',
          before ? 'drop-before' : '',
          after ? 'drop-after' : '',
          taskOver === l.id ? 'task-over' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        title={`${l.name} · 双击重命名；按住 0.2 秒可拖动排序，也可拖进其他分组；任务可直接拖到这里`}
        onPointerDown={(e) => startPress(e, 'list', l.id, l.name, l.color)}
        onPointerMove={movePress}
        onPointerUp={clearPress}
        onPointerCancel={clearPress}
        onClick={() => {
          if (Date.now() < suppressClick.current) return; // 刚拖完，别顺带切视图
          onChange('list:' + l.id);
        }}
        onDoubleClick={() => onRenameList(l)}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('text/plain')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (taskOver !== l.id) setTaskOver(l.id);
        }}
        onDragLeave={() => setTaskOver((prev) => (prev === l.id ? null : prev))}
        onDrop={(e) => {
          const taskId = e.dataTransfer.getData('text/plain');
          if (taskId) {
            e.preventDefault();
            moveTaskToList(taskId, l.id, l.name);
          }
        }}
      >
        <span className="dot" style={{ background: l.color }} />
        <span className="nav-label">{l.name}</span>
        {count > 0 && <span className="nav-count">{count}</span>}
      </button>
    );
  };

  return (
    <aside className={`sidebar ${drag ? 'is-dragging' : ''}`}>
      <div className="brand">
        <ProfileMenu
          state={state}
          placement="brand"
          onAccount={onOpenAccount}
          onSettings={onOpenSettings}
        />
        <div className="brand-text">
          <div className="brand-name">ToDo</div>
          <div className="brand-sub">点击头像 · 账户与设置</div>
        </div>
        <button className="icon-btn side-collapse" title="收起侧栏" aria-label="收起侧栏" onClick={onCollapse}>
          <Icon name="close" size={16} />
        </button>
      </div>

      <nav className="nav">
        {SMART_VIEWS.map((v) => (
          <button
            key={v.key}
            className={`nav-item ${view === v.key ? 'active' : ''}`}
            onClick={() => onChange(v.key)}
          >
            <Icon name={v.icon} />
            <span className="nav-label">{v.label}</span>
            {counts[v.key] > 0 && <span className="nav-count">{counts[v.key]}</span>}
          </button>
        ))}
      </nav>

      <div className="nav-section" ref={navRef}>
        <div className="nav-heading">
          <span>清单</span>
          <button className="icon-btn" title="新建分组" onClick={onNewGroup}>
            <Icon name="group" size={15} />
          </button>
        </div>

        <div className="list-zone" data-group-id="__root__">
          {ungrouped.map((l, i) => renderList(l, null, i, ungrouped.length))}
        </div>

        {groups.map((g, gi) => {
          const own = lists.filter((l) => l.groupId === g.id);
          const gBefore = hint?.kind === 'group' && hint.index === gi;
          const gAfter = hint?.kind === 'group' && hint.index === groups.length && gi === groups.length - 1;
          return (
            <div
              key={g.id}
              data-group-block={g.id}
              className={[
                'group-block',
                drag?.kind === 'group' && drag.id === g.id ? 'dragging' : '',
                gBefore ? 'drop-before' : '',
                gAfter ? 'drop-after' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div
                className={`group-title ${pressing === g.id ? 'pressing' : ''}`}
                title="双击重命名分组；按住 0.2 秒可拖动调整分组顺序"
                onPointerDown={(e) => startPress(e, 'group', g.id, g.name)}
                onPointerMove={movePress}
                onPointerUp={clearPress}
                onPointerCancel={clearPress}
                onDoubleClick={() => onRenameGroup({ id: g.id, name: g.name })}
              >
                <span>{g.name}</span>
                <button className="icon-btn" title="在此分组下新建清单" onClick={() => onNewList(g.id)}>
                  <Icon name="plus" size={14} />
                </button>
              </div>
              <div className="list-zone" data-group-id={g.id}>
                {own.map((l, i) => renderList(l, g.id, i, own.length))}
              </div>
            </div>
          );
        })}

        <button className="nav-item nav-sub ghost" onClick={() => onNewList(null)}>
          <Icon name="plus" size={15} />
          <span className="nav-label">新建清单</span>
        </button>
      </div>

      <div className="sidebar-foot">
        {/* 只做状态展示：同步入口统一在左上角头像 → 设置里，避免两处入口行为不一致 */}
        <div className="sync-entry sync-status" title={state.sync.message || '同步状态'}>
          <Icon name="cloud" />
          <span className="nav-label">
            同步状态
            <span className="nav-note">
              {state.sync.phase === 'ok' ? '已同步' : state.sync.message.slice(0, 12) || '未同步'}
            </span>
          </span>
          <span className={`status-dot ${syncDot}`} />
        </div>
        <div className="device-line" title="本机设备标识，用于区分同步来源">
          设备 {state.deviceId.slice(0, 12)}
        </div>
      </div>

      {drag && (
        <div className="drag-tip">
          <Icon name="move" size={14} /> 拖动「{drag.name}」调整位置，松手生效 · Esc 取消
        </div>
      )}

      {/* 跟随指针的拖拽浮标：让「已经在拖了」这件事一眼可见。
          走 portal 挂到 body，避免被侧栏的 overflow / transform 裁掉 */}
      {drag &&
        ghost &&
        createPortal(
          // 靠近顶部时改为落在指针下方，避免被视口裁掉
          <div
            className="drag-ghost"
            style={{
              left: ghost.x + 14,
              top: ghost.y < 64 ? ghost.y + 16 : ghost.y - 30,
            }}
          >
            <span
              className={`drag-ghost-dot ${drag.kind === 'group' ? 'square' : ''}`}
              style={drag.color ? { background: drag.color } : undefined}
            />
            <span className="drag-ghost-label">{drag.name}</span>
            <Icon name="move" size={12} />
          </div>,
          document.body,
        )}
    </aside>
  );
}
