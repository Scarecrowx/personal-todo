import { useRef, useState } from 'react';
import { AVATAR_LIMITS } from '../core/assets';
import { dateStamp } from '../core/backup';
import type { AppState } from '../core/store';
import { store } from '../core/store';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { SyncBody } from './SyncBody';
import { toast } from './Toast';
import { formatTime } from './hooks';

/** 面板一级分区：账户 / 设置 */
export type SettingsTab = 'account' | 'settings';
/** 设置里的三个分组 */
export type SettingsSection = 'sync' | 'backup' | 'lan';

interface Props {
  state: AppState;
  tab: SettingsTab;
  /** 进入设置后直接定位到某个分组；null 表示停在设置首页 */
  section: SettingsSection | null;
  onTab: (t: SettingsTab) => void;
  onSection: (s: SettingsSection | null) => void;
  onClose: () => void;
}

const TABS: { key: SettingsTab; label: string; icon: string }[] = [
  { key: 'account', label: '账户', icon: 'user' },
  { key: 'settings', label: '设置', icon: 'settings' },
];

const SECTIONS: { key: SettingsSection; label: string; icon: string; desc: string }[] = [
  {
    key: 'sync',
    label: '数据同步',
    icon: 'cloud',
    desc: '坚果云 WebDAV 备份与多设备同步，查看并处理冲突',
  },
  {
    key: 'backup',
    label: '数据备份',
    icon: 'download',
    desc: '一键备份、导出任务表格、从备份恢复',
  },
  {
    key: 'lan',
    label: '局域网',
    icon: 'wifi',
    desc: '同一 Wi-Fi 下电脑与手机直连互传，不走云端',
  },
];

/** 触发浏览器下载；延迟释放 URL，避免部分浏览器还没读完就被撤销 */
function download(name: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function SettingsPanel({ state, tab, section, onTab, onSection, onClose }: Props) {
  const profile = state.settings.profile;
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(profile.name);
  const [lastBackup, setLastBackup] = useState<string | null>(() => {
    try {
      return localStorage.getItem('todo.lastBackupAt');
    } catch {
      return null;
    }
  });

  const limitMb = AVATAR_LIMITS.maxBytes / 1024 / 1024;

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

  const syncText =
    state.sync.phase === 'ok'
      ? '已同步'
      : state.sync.phase === 'syncing'
        ? '同步中'
        : state.sync.phase === 'error'
          ? '同步异常'
          : '未同步';

  const sectionMeta = SECTIONS.find((s) => s.key === section);

  function sectionStatus(key: SettingsSection): string {
    if (key === 'sync') {
      if (state.conflicts.length > 0) return `${state.conflicts.length} 条冲突`;
      return state.settings.webdav.username ? syncText : '未配置';
    }
    if (key === 'backup') return `${state.logs.length} 条同步记录`;
    return state.settings.lan.hostEnabled ? '主机已开启' : '未开启';
  }

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <div>
            <h2>{tab === 'account' ? '账户' : '设置'}</h2>
            <p className="modal-sub">
              {tab === 'account'
                ? '头像与昵称只存在本机，不参与同步'
                : '数据同步、数据备份与局域网都在这里管理；业务数据永远只增不改'}
            </p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="tabs">
          {TABS.map((t) => (
            <button
              key={t.key}
              className={tab === t.key ? 'tab active' : 'tab'}
              onClick={() => {
                onTab(t.key);
                if (t.key === 'settings') onSection(null);
              }}
            >
              <Icon name={t.icon} size={15} /> {t.label}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {tab === 'account' && (
            <div className="panel">
              <div className="profile-card">
                <Avatar asset={state.avatar.current} name={profile.name} size={76} />
                <div className="profile-main">
                  <div className="profile-name">{profile.name}</div>
                  <div className="profile-meta">
                    {state.avatar.current
                      ? `${state.avatar.current.width}×${state.avatar.current.height} · ${Math.round(
                          state.avatar.current.bytes / 1024,
                        )} KB`
                      : '尚未设置头像，当前显示昵称首字'}
                  </div>
                  <div className="btn-row profile-actions">
                    <button className="btn btn-primary" disabled={busy} onClick={() => fileRef.current?.click()}>
                      <Icon name="image" size={15} />{' '}
                      {busy ? '处理中…' : state.avatar.current ? '更换头像图片' : '选择图片'}
                    </button>
                    {state.avatar.current && (
                      <button
                        className="btn btn-ghost"
                        onClick={async () => {
                          await store.updateSettings({ profile: { avatarId: null, avatarAt: null } });
                          await store.loadAvatarState();
                          toast('已移除头像，原图仍保留在历史记录里', 'info');
                        }}
                      >
                        移除
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <input
                ref={fileRef}
                type="file"
                accept={AVATAR_LIMITS.acceptAttr}
                style={{ display: 'none' }}
                onChange={(e) => onPick(e.target.files?.[0])}
              />

              <label className="form-row">
                <span>昵称</span>
                <input
                  className="input"
                  value={name}
                  maxLength={20}
                  placeholder="最多 20 字"
                  onChange={(e) => setName(e.target.value)}
                  onBlur={async () => {
                    const v = name.trim();
                    if (!v || v === profile.name) {
                      setName(profile.name);
                      return;
                    }
                    try {
                      await store.renameProfile(v);
                      toast('昵称已更新', 'success');
                    } catch (e) {
                      toast(e instanceof Error ? e.message : String(e), 'error');
                    }
                  }}
                />
              </label>

              <label className="form-row">
                <span>图片名称</span>
                <input
                  className="input"
                  value={state.avatar.current?.originName || '—'}
                  readOnly
                  title="所选图片的原文件名，作为资源标识保留，不会被改写"
                />
              </label>

              <div className="spec-box">
                <div className="spec-title">头像要求（与 Microsoft 365 / Teams 一致）</div>
                <ul className="spec-list">
                  <li>
                    文件大小 <b>≤ {limitMb} MB</b>
                  </li>
                  <li>
                    格式 <b>JPG / PNG / GIF</b>（GIF 只取第一帧）
                  </li>
                  <li>
                    建议 <b>
                      {AVATAR_LIMITS.target}×{AVATAR_LIMITS.target}
                    </b>{' '}
                    方形，短边最小 <b>{AVATAR_LIMITS.minSide}px</b>
                  </li>
                  <li>
                    非方形图片会按中心自动裁成 1:1，再缩到 {AVATAR_LIMITS.target}px 保存
                  </li>
                </ul>
              </div>

              {state.avatar.history.length > 0 && (
                <div className="avatar-history">
                  <div className="spec-title">用过的头像（点击切回，原图不会被删除）</div>
                  <div className="avatar-strip">
                    {state.avatar.history.map((a) => (
                      <button
                        key={a.id}
                        className={`avatar-slot ${profile.avatarId === a.id ? 'on' : ''}`}
                        title={`${formatTime(a.createdAt)} · ${a.originWidth}×${a.originHeight}`}
                        onClick={async () => {
                          await store.useAvatar(a.id);
                          toast('已切换到这张头像', 'success');
                        }}
                      >
                        <img src={a.dataUrl} alt="历史头像" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <p className="panel-tip">
                头像与昵称保存在本机（IndexedDB 独立的 assets 表），不参与坚果云 / 局域网同步；
                换头像只是新增一条资源并移动指针，旧图始终保留。
              </p>
            </div>
          )}

          {tab === 'settings' && !section && (
            <div className="panel panel-fill">
              <div className="settings-list">
                {SECTIONS.map((s) => (
                  <button key={s.key} className="settings-row" onClick={() => onSection(s.key)}>
                    <span className="settings-icon">
                      <Icon name={s.icon} size={18} />
                    </span>
                    <span className="settings-text">
                      <span className="settings-label">{s.label}</span>
                      <span className="settings-desc">{s.desc}</span>
                    </span>
                    <span
                      className={`settings-status ${
                        (s.key === 'sync' && state.sync.phase === 'error') ||
                        (s.key === 'sync' && state.conflicts.length > 0)
                          ? 'warn'
                          : ''
                      }`}
                    >
                      {sectionStatus(s.key)}
                    </span>
                    <Icon name="chevron" size={16} />
                  </button>
                ))}
              </div>
              <p className="panel-tip">
                这里只做本机偏好与同步通道的配置。任务、清单、修改记录的增删改都走操作日志，
                任何一次修改都能在任务详情的「历史」里查到。
              </p>
            </div>
          )}

          {tab === 'settings' && section && (
            <div className="panel panel-flush">
              <div className="section-bar">
                <button className="section-back" onClick={() => onSection(null)}>
                  <Icon name="arrow-left" size={15} /> 设置
                </button>
                <span className="section-name">{sectionMeta?.label}</span>
              </div>

              {section === 'sync' && <SyncBody state={state} initialTab="cloud" tabs={['cloud', 'conflict']} />}
              {section === 'lan' && <SyncBody state={state} initialTab="lan" showTabs={false} />}

              {section === 'backup' && (
                <div className="panel">
                  <div className="btn-row">
                    <button
                      className="btn btn-primary"
                      onClick={async () => {
                        const json = await store.exportBackup();
                        const name = `ToDo-备份-${dateStamp()}.json`;
                        download(name, json, 'application/json');
                        const at = new Date().toISOString();
                        localStorage.setItem('todo.lastBackupAt', at);
                        setLastBackup(at);
                        toast('已导出完整备份', 'success');
                      }}
                    >
                      <Icon name="download" size={15} /> 一键备份
                    </button>
                    <button
                      className="btn"
                      onClick={async () => {
                        const csv = await store.exportCsv();
                        download(`ToDo-任务-${dateStamp()}.csv`, csv, 'text/csv;charset=utf-8');
                        toast('已导出任务表格，可用 Excel 打开', 'success');
                      }}
                    >
                      <Icon name="list" size={15} /> 导出表格
                    </button>
                    <label className="btn">
                      <Icon name="upload" size={15} /> 从备份恢复
                      <input
                        type="file"
                        accept=".json,application/json"
                        style={{ display: 'none' }}
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f) return;
                          const text = await f.text();
                          try {
                            const r = await store.importBackup(text);
                            const extra = r.skipped ? `，跳过 ${r.skipped} 条损坏记录` : '';
                            toast(`已恢复：合并 ${r.applied} 条修改${extra}`, 'success');
                          } catch (err) {
                            toast('恢复失败：' + (err instanceof Error ? err.message : String(err)), 'error');
                          }
                        }}
                      />
                    </label>
                  </div>

                  <p className="panel-desc">
                    备份是一个自描述的 JSON 文件（含导出时间、版本与全部操作历史），换电脑后导入即可重建；
                    导入会自动识别旧版备份，不需要选择格式。表格只导出当前任务，不含历史。
                  </p>
                  <div className="status-line">
                    上次备份：{lastBackup ? formatTime(new Date(lastBackup).getTime()) : '还没有导出过'}
                  </div>

                  <div className="log-block">
                    <div className="log-head">最近同步记录</div>
                    {state.logs.length === 0 && <div className="empty-hint">暂无记录</div>}
                    {state.logs.map((l, i) => (
                      <div key={i} className="log-row">
                        <span className={l.ok ? 'log-ok' : 'log-err'}>
                          {l.channel === 'webdav' ? '坚果云' : '局域网'}
                        </span>
                        <span>{formatTime(l.at)}</span>
                        <span>
                          上传 {l.pushed} / 下载 {l.pulled}
                        </span>
                        <span className="log-msg">{l.message}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
