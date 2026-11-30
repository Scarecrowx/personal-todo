import { useEffect, useRef, useState } from 'react';
import { AVATAR_LIMITS } from '../core/assets';
import type { AppState } from '../core/store';
import { store } from '../core/store';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { toast } from './Toast';

interface Props {
  state: AppState;
  /**
   * brand：左上角 ToDo 品牌位（侧栏展开时的默认位置）
   * topbar：侧栏收起后顶栏左上角的兜底入口，避免头像随侧栏一起消失
   */
  placement?: 'brand' | 'topbar';
  onAccount: () => void;
  onSettings: () => void;
}

const MENU_WIDTH = 236;

/**
 * 左上角头像 + 下拉菜单。菜单只有两项：账户、设置。
 * 同步（坚果云 / 局域网）与数据备份都收在「设置」下面，不再散落到侧栏底部。
 */
export function ProfileMenu({ state, placement = 'brand', onAccount, onSettings }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    // 滚动或改窗口大小时关掉，避免固定定位的菜单和锚点脱节
    window.addEventListener('resize', () => setOpen(false));
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  /** 再次点击头像 = 直接换头像图片，不用先点进账户 */
  async function onPick(file: File | undefined | null) {
    if (!file) return;
    setBusy(true);
    try {
      await store.setAvatarFromFile(file);
      toast('头像已更新', 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function toggle() {
    if (open) {
      setOpen(false);
      fileRef.current?.click();
      return;
    }
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      // 固定定位：侧栏是 overflow:hidden，绝对定位的下拉会被裁掉
      const left = Math.max(8, Math.min(r.left, window.innerWidth - MENU_WIDTH - 8));
      setPos({ left, top: Math.round(r.bottom + 8) });
    }
    setOpen(true);
  }

  const profile = state.settings.profile;
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div className={`profile-menu ${placement}`}>
      <button
        ref={btnRef}
        className={`avatar-btn ${open ? 'open' : ''}`}
        onClick={toggle}
        title={busy ? '正在处理图片…' : '账户与设置 · 再次点击可直接更换头像'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="账户与设置"
      >
        <Avatar asset={state.avatar.current} name={profile.name} size={placement === 'brand' ? 32 : 30} />
      </button>

      <input
        ref={fileRef}
        type="file"
        accept={AVATAR_LIMITS.acceptAttr}
        style={{ display: 'none' }}
        onChange={(e) => onPick(e.target.files?.[0])}
      />

      {open && (
        <div className="menu menu-fixed" role="menu" ref={menuRef} style={{ left: pos.left, top: pos.top }}>
          <div className="menu-head">
            <Avatar asset={state.avatar.current} name={profile.name} size={40} />
            <div className="menu-head-text">
              <div className="menu-name">{profile.name}</div>
              <div className="menu-sub">本地账户 · 无需登录</div>
            </div>
          </div>

          <button className="menu-item" role="menuitem" onClick={pick(onAccount)}>
            <Icon name="user" size={16} />
            <span>账户</span>
            <span className="menu-note">头像与昵称</span>
          </button>
          <button
            className="menu-item"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              fileRef.current?.click();
            }}
          >
            <Icon name="image" size={16} />
            <span>更换头像图片</span>
            <span className="menu-note">也可再点头像</span>
          </button>
          <button className="menu-item" role="menuitem" onClick={pick(onSettings)}>
            <Icon name="settings" size={16} />
            <span>设置</span>
            <span className="menu-note">同步 · 备份 · 局域网</span>
          </button>

          <div className="menu-foot">
            <span>设备 {state.deviceId.slice(0, 10)}</span>
            <span className="menu-ver">v0.1 MVP</span>
          </div>
        </div>
      )}
    </div>
  );
}
