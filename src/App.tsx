import { useEffect, useRef, useState } from 'react';
import { store } from './core/store';
import { HistoryPanel } from './ui/History';
import { Icon } from './ui/Icon';
import { ProfileMenu } from './ui/ProfileMenu';
import { PromptHost, askText } from './ui/Prompt';
import { SettingsPanel, type SettingsSection, type SettingsTab } from './ui/SettingsPanel';
import { Sidebar } from './ui/Sidebar';
import { TaskDetail } from './ui/TaskDetail';
import { TaskList } from './ui/TaskList';
import { Toaster, toast } from './ui/Toast';
import { useAppState } from './ui/hooks';

/** 清单配色：12 种，取自 Fluent 调色板，保证相邻色在浅底上也能区分 */
const COLORS = [
  '#0f6cbd', // 蓝
  '#0078d4', // 亮蓝
  '#00b7c3', // 青
  '#0f7b6c', // 墨绿
  '#498205', // 草绿
  '#986f0b', // 金
  '#ca5010', // 橙
  '#d13438', // 红
  '#c239b3', // 品红
  '#8764b8', // 紫
  '#5c2e91', // 深紫
  '#69797e', // 灰蓝
];

/** 清单/分组名的字数上限：与需求一致，20 字 */
const NAME_MAX = 20;

/** 与 styles.css 的 .nav-wrap 断点保持一致 */
const NARROW = '(max-width: 760px)';

/** 侧栏宽度：用户可拖拽调整，落盘在本机 localStorage（纯界面偏好，不写业务数据） */
const NAV_W_KEY = 'todo.navWidth';
const NAV_W_DEFAULT = 252;
/** 兜底上限：再宽就把正文挤得没法看了 */
const NAV_W_MAX = 520;

function readNavWidth(): number {
  const v = Number(localStorage.getItem(NAV_W_KEY));
  return Number.isFinite(v) && v >= 140 && v <= NAV_W_MAX + 80 ? Math.round(v) : NAV_W_DEFAULT;
}

export default function App() {
  const state = useAppState();
  const [view, setView] = useState('myday');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('account');
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ id: string; title: string } | null>(null);
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  // 宽屏默认展开（侧栏是常驻栏），窄屏默认收起（侧栏变成抽屉）
  const [navOpen, setNavOpen] = useState(() => !window.matchMedia(NARROW).matches);
  const [bootError, setBootError] = useState<string | null>(null);

  // ---------- 侧栏宽度 ----------
  const [navW, setNavW] = useState(readNavWidth);
  /** 由侧栏按「当前标题长度」量出来的下限，保证调窄也不会把标题截断 */
  const [navMin, setNavMin] = useState(190);
  const [resizing, setResizing] = useState(false);
  const resizeFrom = useRef<{ x: number; w: number } | null>(null);

  const navWidth = Math.max(navW, navMin);

  const clampNavW = (px: number) => {
    const hardMax = Math.min(NAV_W_MAX, Math.max(navMin + 40, window.innerWidth - 360));
    return Math.round(Math.min(Math.max(px, navMin), hardMax));
  };

  function persistNavW(px: number) {
    try {
      localStorage.setItem(NAV_W_KEY, String(px));
    } catch {
      /* 隐私模式下写不了，忽略即可 */
    }
  }

  function onResizeDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeFrom.current = { x: e.clientX, w: navWidth };
    setResizing(true);
  }

  function onResizeMove(e: React.PointerEvent<HTMLDivElement>) {
    const from = resizeFrom.current;
    if (!from) return;
    setNavW(clampNavW(from.w + (e.clientX - from.x)));
  }

  function onResizeUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!resizeFrom.current) return;
    resizeFrom.current = null;
    setResizing(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 指针已经释放 */
    }
    persistNavW(clampNavW(navW));
  }

  // 窗口变窄时把宽度收回来，避免正文被挤没
  useEffect(() => {
    const onResize = () => setNavW((prev) => clampNavW(prev));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navMin]);

  useEffect(() => {
    let mounted = true;
    store
      .init()
      .catch((e) => {
        if (mounted) setBootError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      mounted = false;
    };
  }, []);

  // 拖动窗口跨过断点时同步切换形态，避免从窄屏拉宽后侧栏仍是收起状态
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const on = () => {
      setNarrow(mq.matches);
      setNavOpen(!mq.matches);
    };
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  // 窄屏抽屉打开时，Esc 关闭
  useEffect(() => {
    if (!navOpen || !narrow) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNavOpen(false);
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [navOpen, narrow]);

  const selected = selectedId ? state.tasks.find((t) => t.id === selectedId) || null : null;

  /** 左上角头像 → 账户：头像与昵称 */
  function openAccount() {
    setSettingsTab('account');
    setSettingsSection(null);
    setShowSettings(true);
    // 窄屏下面板是全屏的，抽屉必须让开，否则会盖在面板上
    if (narrow) setNavOpen(false);
  }
  /** 左上角头像 → 设置：数据同步 / 数据备份 / 局域网 */
  function openSettings(section: SettingsSection | null = null) {
    setSettingsTab('settings');
    setSettingsSection(section);
    setShowSettings(true);
    if (narrow) setNavOpen(false);
  }

  async function newList(groupId: string | null) {
    const groupName = groupId ? state.groups.find((g) => g.id === groupId)?.name : null;
    const res = await askText({
      title: '新建清单',
      label: groupName ? `将创建在「${groupName}」分组下` : '将创建在清单根目录下',
      placeholder: '例如：项目跟进',
      confirmText: '创建',
      colors: COLORS,
      maxLength: NAME_MAX,
      hint: `清单名最多 ${NAME_MAX} 字，创建后可在任务详情里调整归属。`,
    });
    if (!res) return;
    await store.createList(res.text, res.color || COLORS[0], groupId);
    toast(`清单「${res.text}」已创建`, 'success');
  }

  async function newGroup() {
    const res = await askText({
      title: '新建分组',
      label: '分组用于把多个清单归类',
      placeholder: '例如：工作',
      confirmText: '创建',
      maxLength: NAME_MAX,
      hint: `分组名最多 ${NAME_MAX} 字，创建后可在分组标题右侧的加号新建清单。`,
    });
    if (!res) return;
    await store.createGroup(res.text);
    toast(`分组「${res.text}」已创建`, 'success');
  }

  /** 双击清单名 → 重命名（顺带可改颜色，一次改动记一条日志） */
  async function renameList(l: { id: string; name: string; color: string }) {
    const res = await askText({
      title: '重命名清单',
      label: `当前名称：${l.name}`,
      value: l.name,
      confirmText: '保存',
      colors: COLORS,
      initialColor: l.color,
      maxLength: NAME_MAX,
      hint: `名称最多 ${NAME_MAX} 字；改名与改色都会写入修改记录，历史里可查。`,
    });
    if (!res) return;
    await store.renameList(l.id, res.text, res.color);
    if (res.text !== l.name) toast(`清单已重命名为「${res.text}」`, 'success');
  }

  /** 双击分组标题 → 重命名 */
  async function renameGroup(g: { id: string; name: string }) {
    const res = await askText({
      title: '重命名分组',
      label: `当前名称：${g.name}`,
      value: g.name,
      confirmText: '保存',
      maxLength: NAME_MAX,
      hint: `分组名最多 ${NAME_MAX} 字。`,
    });
    if (!res || res.text === g.name) return;
    await store.renameGroup(g.id, res.text);
    toast(`分组已重命名为「${res.text}」`, 'success');
  }

  if (bootError) {
    return (
      <div className="boot boot-error">
        <div className="boot-title">本地数据库无法打开</div>
        <div className="boot-hint">{bootError}</div>
        <div className="boot-hint">请确认浏览器未处于无痕模式，且未禁用 IndexedDB。</div>
      </div>
    );
  }

  if (!state.ready) {
    return (
      <div className="boot">
        <div className="boot-mark">T</div>
        <div className="boot-title">正在加载本地数据…</div>
      </div>
    );
  }

  return (
    <div
      className={`app ${navOpen ? 'nav-open' : 'nav-closed'} ${resizing ? 'resizing' : ''}`}
      style={{ ['--nav-w' as string]: `${navWidth}px` }}
    >
      <div className={`nav-wrap ${navOpen ? 'open' : 'closed'}`}>
        <Sidebar
          state={state}
          view={view}
          onChange={(v) => {
            setView(v);
            setSearch('');
            // 只在抽屉模式下自动收起；宽屏常驻侧栏不应因为切换视图而消失
            if (narrow) setNavOpen(false);
          }}
          onOpenAccount={openAccount}
          onOpenSettings={() => openSettings(null)}
          onNewList={newList}
          onNewGroup={newGroup}
          onRenameList={renameList}
          onRenameGroup={renameGroup}
          onCollapse={() => setNavOpen(false)}
          onMinWidth={setNavMin}
        />
      </div>

      {/* 侧栏宽度拖拽条：下限由标题长度决定，双击恢复默认 */}
      {navOpen && !narrow && (
        <div
          className={`nav-resizer ${resizing ? 'on' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="调整侧栏宽度"
          aria-valuenow={navWidth}
          aria-valuemin={navMin}
          aria-valuemax={NAV_W_MAX}
          tabIndex={0}
          title={`拖动调整侧栏宽度（最小 ${navMin}px，按最长标题自动算）· 双击恢复默认`}
          onPointerDown={onResizeDown}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeUp}
          onPointerCancel={onResizeUp}
          onDoubleClick={() => {
            setNavW(NAV_W_DEFAULT);
            persistNavW(NAV_W_DEFAULT);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const next = clampNavW(navWidth + (e.key === 'ArrowLeft' ? -16 : 16));
            setNavW(next);
            persistNavW(next);
          }}
        />
      )}

      {navOpen && narrow && <div className="nav-backdrop" onClick={() => setNavOpen(false)} />}

      <div className="content">
        <div className="topbar">
          <button
            className="icon-btn nav-toggle"
            title={navOpen ? '收起侧栏' : '展开侧栏'}
            aria-label={navOpen ? '收起侧栏' : '展开侧栏'}
            onClick={() => setNavOpen((v) => !v)}
          >
            <Icon name="menu" size={18} />
          </button>
          {/* 侧栏收起后左上角头像随之隐藏，这里补一个同款入口，保证账户/设置始终可达 */}
          {!navOpen && (
            <ProfileMenu
              state={state}
              placement="topbar"
              onAccount={openAccount}
              onSettings={() => openSettings(null)}
            />
          )}
          <div className="search-box">
            <Icon name="search" size={16} />
            <input
              value={search}
              placeholder="搜索任务…"
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className={`sync-pill sync-${state.sync.phase}`} onClick={() => openSettings('sync')}>
            <Icon name="sync" size={15} />
            <span>{state.sync.phase === 'syncing' ? '同步中' : state.sync.phase === 'ok' ? '已同步' : '未同步'}</span>
          </div>
        </div>

        <div
          className="content-body"
          onClick={() => {
            // 点右侧空白区域收起抽屉（仅窄屏生效，宽屏侧栏是常驻布局）
            if (narrow && navOpen) setNavOpen(false);
          }}
        >
          <TaskList
            state={state}
            view={view}
            search={search}
            selectedId={selectedId}
            onSelect={(id) => setSelectedId(id)}
          />
          {selected && (
            <TaskDetail
              // 换任务时强制重建：让上一条任务的未保存草稿在卸载时落库，不会串到下一条
              key={selected.id}
              task={selected}
              state={state}
              onClose={() => setSelectedId(null)}
              onShowHistory={() => setHistoryTarget({ id: selected.id, title: selected.title })}
            />
          )}
        </div>
      </div>

      {showSettings && (
        <SettingsPanel
          state={state}
          tab={settingsTab}
          section={settingsSection}
          onTab={setSettingsTab}
          onSection={setSettingsSection}
          onClose={() => setShowSettings(false)}
        />
      )}
      {historyTarget && (
        <HistoryPanel
          entityType="task"
          entityId={historyTarget.id}
          title={historyTarget.title}
          onClose={() => setHistoryTarget(null)}
        />
      )}
      <Toaster />
      <PromptHost />
    </div>
  );
}
