import { useEffect, useState } from 'react';
import type { AppState } from '../core/store';
import { store } from '../core/store';
import { fieldLabel } from '../core/types';
import {
  friendlyError,
  lanBridgeAvailable,
  lanHostStatus,
  lanSyncAsHost,
  lanSyncAsPeer,
  startLanHost,
  stopLanHost,
  syncViaWebDav,
  testWebDav,
} from '../sync/syncEngine';
import { formatTime } from './hooks';
import { Icon } from './Icon';
import { toast } from './Toast';

export type SyncTab = 'cloud' | 'lan' | 'conflict';

interface Props {
  state: AppState;
  initialTab?: SyncTab;
  /** 由外层（设置 → 数据同步 / 局域网）决定是否显示分区切换条 */
  showTabs?: boolean;
  /** 只展示其中几个分区；未列出的一律不渲染 */
  tabs?: SyncTab[];
}

const TAB_META: Record<SyncTab, { label: string; icon: string }> = {
  cloud: { label: '坚果云', icon: 'cloud' },
  lan: { label: '局域网', icon: 'wifi' },
  conflict: { label: '冲突', icon: 'flag' },
};

function genPin(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

/**
 * 同步设置的主体内容（坚果云 / 局域网 / 冲突）。
 * 只负责内容，不带弹窗外壳——由 Settings 以「设置 → 同步」的形式承载。
 */
export function SyncBody({ state, initialTab = 'cloud', showTabs = true, tabs }: Props) {
  const visibleTabs = tabs && tabs.length > 0 ? tabs : (['cloud', 'lan', 'conflict'] as SyncTab[]);
  const [tab, setTab] = useState<SyncTab>(initialTab);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);

  const [url, setUrl] = useState(state.settings.webdav.url);
  const [user, setUser] = useState(state.settings.webdav.username);
  const [pass, setPass] = useState(state.settings.webdav.password);
  const [davPath, setDavPath] = useState(state.settings.webdav.path);

  const [port, setPort] = useState(String(state.settings.lan.port || 51789));
  const [pin, setPin] = useState(state.settings.lan.pin || genPin());
  const [peerUrl, setPeerUrl] = useState(state.settings.lan.peerUrl || '');
  const [peerPin, setPeerPin] = useState('');

  const [host, setHost] = useState<{ running: boolean; port: number; addresses: string[]; stored: number } | null>(
    null,
  );

  const canHost = lanBridgeAvailable();

  useEffect(() => {
    lanHostStatus().then((s) => s && setHost(s));
  }, []);

  async function saveCloud(next?: Partial<{ url: string; username: string; password: string; path: string }>) {
    await store.updateSettings({
      webdav: {
        ...state.settings.webdav,
        enabled: true,
        url,
        username: user,
        password: pass,
        path: davPath,
        ...(next || {}),
      },
    });
  }

  async function run(key: string, fn: () => Promise<string>) {
    setBusy(key);
    setMsg(null);
    try {
      const text = await fn();
      setMsg({ kind: 'ok', text });
    } catch (e) {
      setMsg({ kind: 'err', text: friendlyError(e) });
    } finally {
      setBusy('');
    }
  }

  const conflictList = state.conflicts;

  function entityTitle(id: string): string {
    const t = state.tasks.find((x) => x.id === id);
    if (t) return t.title || '（无标题任务）';
    const l = state.lists.find((x) => x.id === id);
    if (l) return l.name;
    const g = state.groups.find((x) => x.id === id);
    return g ? g.name : id;
  }

  return (
    <div className="sync-body">
      {showTabs && visibleTabs.length > 1 && (
        <div className="tabs tabs-inner">
          {visibleTabs.map((k) => (
            <button key={k} className={tab === k ? 'tab active' : 'tab'} onClick={() => setTab(k)}>
              <Icon name={TAB_META[k].icon} size={15} /> {TAB_META[k].label}
              {k === 'conflict' && conflictList.length > 0 && (
                <span className="tab-badge">{conflictList.length}</span>
              )}
            </button>
          ))}
        </div>
      )}

      {msg && <div className={`notice notice-${msg.kind}`}>{msg.text}</div>}

      {tab === 'cloud' && (
        <div className="panel">
          <p className="panel-desc">
            使用坚果云 WebDAV。密码请填写「应用密码」：坚果云网页端 → 账户信息 → 安全选项 → 添加应用 →
            生成应用密码，<b>不要填登录密码</b>。
          </p>
          <label className="form-row">
            <span>服务器</span>
            <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
          <label className="form-row">
            <span>账号</span>
            <input
              className="input"
              placeholder="坚果云登录邮箱"
              value={user}
              onChange={(e) => setUser(e.target.value)}
            />
          </label>
          <label className="form-row">
            <span>应用密码</span>
            <input className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} />
          </label>
          <label className="form-row">
            <span>同步路径</span>
            <input className="input" value={davPath} onChange={(e) => setDavPath(e.target.value)} />
          </label>

          <div className="btn-row">
            <button
              className="btn"
              disabled={!!busy}
              onClick={() =>
                run('test', async () => {
                  await saveCloud();
                  return testWebDav(store);
                })
              }
            >
              {busy === 'test' ? '测试中…' : '测试连接'}
            </button>
            <button
              className="btn btn-primary"
              disabled={!!busy}
              onClick={() =>
                run('sync', async () => {
                  await saveCloud();
                  const r = await syncViaWebDav(store);
                  if (r.conflicts) return `同步完成，但有 ${r.conflicts} 处冲突需要在「冲突」页处理`;
                  return `同步完成：上传 ${r.pushed} 条，下载 ${r.pulled} 条`;
                })
              }
            >
              {busy === 'sync' ? '同步中…' : '立即同步'}
            </button>
          </div>

          <div className="status-line">
            上次同步：{state.sync.lastSyncAt ? formatTime(state.sync.lastSyncAt) : '从未'}
            {state.sync.lastSyncAt && ` · 上传 ${state.sync.lastPushed} / 下载 ${state.sync.lastPulled}`}
          </div>
          <p className="panel-tip">
            每次同步只会上传本机新增的操作段文件，不会改写云端已有文件；删除他人的数据在协议层就不成立。
          </p>
        </div>
      )}

      {tab === 'lan' && (
        <div className="panel">
          {!canHost && (
            <div className="notice notice-info">
              当前是浏览器预览环境，无法作为「电脑端主机」。用 Windows 桌面版（npm run electron）即可开启热点；
              手机端可以连接电脑端。
            </div>
          )}

          <div className="lan-roles">
            <div className={`role-card ${canHost ? '' : 'disabled'}`}>
              <div className="role-head">
                <Icon name="wifi" size={16} />
                <b>电脑端：作为主机</b>
              </div>
              <p className="role-desc">开启后手机可在同一 Wi-Fi 下输入 IP 与配对码直连。</p>
              <label className="form-row">
                <span>端口</span>
                <input className="input input-sm" value={port} onChange={(e) => setPort(e.target.value)} />
              </label>
              <label className="form-row">
                <span>配对码</span>
                <div className="pin-row">
                  <input className="input input-sm" value={pin} onChange={(e) => setPin(e.target.value)} />
                  <button className="btn btn-tiny" onClick={() => setPin(genPin())}>
                    重新生成
                  </button>
                </div>
              </label>

              <div className="btn-row">
                <button
                  className="btn btn-primary"
                  disabled={!canHost || !!busy}
                  onClick={() =>
                    run('host', async () => {
                      await store.updateSettings({ lan: { hostEnabled: true, port: Number(port), pin } });
                      const s = await startLanHost(Number(port), pin);
                      setHost(s);
                      return `服务已开启：端口 ${s.port}，配对码 ${pin}`;
                    })
                  }
                >
                  {busy === 'host' ? '启动中…' : '开启局域网服务'}
                </button>
                <button
                  className="btn"
                  disabled={!canHost || !!busy}
                  onClick={() =>
                    run('hostsync', async () => {
                      const r = await lanSyncAsHost(store);
                      return `已收发：收到 ${r.pulled} 条，发出 ${r.pushed} 条`;
                    })
                  }
                >
                  与已连接设备同步
                </button>
                <button
                  className="btn btn-ghost"
                  disabled={!canHost}
                  onClick={() =>
                    run('stop', async () => {
                      await stopLanHost();
                      setHost({ running: false, port: Number(port), addresses: [], stored: 0 });
                      return '服务已停止';
                    })
                  }
                >
                  停止服务
                </button>
              </div>

              {host?.running && (
                <div className="host-info">
                  <div className="host-label">在手机端输入以下地址之一：</div>
                  {host.addresses.length === 0 && <div className="mono-line">未检测到局域网地址</div>}
                  {host.addresses.map((a) => (
                    <div key={a} className="mono-line">
                      {a}:{host.port}
                    </div>
                  ))}
                  <div className="host-label">配对码：{pin}</div>
                  <div className="status-line">缓冲操作数：{host.stored}</div>
                </div>
              )}
            </div>

            <div className="role-card">
              <div className="role-head">
                <Icon name="download" size={16} />
                <b>手机端：连接电脑</b>
              </div>
              <p className="role-desc">输入电脑端显示的 IP 地址与 6 位配对码。</p>
              <label className="form-row">
                <span>IP 地址</span>
                <input
                  className="input"
                  placeholder="192.168.1.23:51789"
                  value={peerUrl}
                  onChange={(e) => setPeerUrl(e.target.value)}
                />
              </label>
              <label className="form-row">
                <span>配对码</span>
                <input
                  className="input input-sm"
                  placeholder="6 位数字"
                  value={peerPin}
                  onChange={(e) => setPeerPin(e.target.value)}
                />
              </label>
              <div className="btn-row">
                <button
                  className="btn btn-primary"
                  disabled={!!busy}
                  onClick={() =>
                    run('peer', async () => {
                      await store.updateSettings({ lan: { hostEnabled: false, peerUrl, pin: peerPin } });
                      const target = peerUrl.includes(':') ? peerUrl : `${peerUrl}:${port}`;
                      const r = await lanSyncAsPeer(store, target, peerPin, Number(port));
                      return `已收发：收到 ${r.pulled} 条，发出 ${r.pushed} 条`;
                    })
                  }
                >
                  {busy === 'peer' ? '连接中…' : '连接并同步'}
                </button>
              </div>
              <p className="panel-tip">
                两端需在同一个 Wi-Fi / 热点下；电脑端防火墙首次可能弹窗，请选择「允许专用网络」。
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'conflict' && (
        <div className="panel">
          {conflictList.length === 0 ? (
            <div className="empty">
              <div className="empty-title">没有待处理的冲突</div>
              <div className="empty-hint">两端同时修改同一个字段时才会产生冲突，两个值都会留档</div>
            </div>
          ) : (
            conflictList.map((c) => (
              <div key={c.id} className="conflict-card">
                <div className="conflict-head">
                  <b>{entityTitle(c.entityId)}</b>
                  <span className="conflict-field">{fieldLabel(c.field)}</span>
                </div>
                <div className="conflict-body">
                  <div className="conflict-side">
                    <div className="side-label">
                      当前生效 · {c.winner.deviceId.slice(0, 10)} · {formatTime(c.winner.at)}
                    </div>
                    <div className="side-value">{String(c.winner.value ?? '空')}</div>
                    <button
                      className="btn btn-tiny"
                      onClick={async () => {
                        await store.resolveConflict(c.id, 'winner');
                        toast('已确认保留当前值', 'success');
                      }}
                    >
                      保留这个
                    </button>
                  </div>
                  <div className="conflict-side">
                    <div className="side-label">
                      被覆盖 · {c.loser.deviceId.slice(0, 10)} · {formatTime(c.loser.at)}
                    </div>
                    <div className="side-value">{String(c.loser.value ?? '空')}</div>
                    <button
                      className="btn btn-tiny"
                      onClick={async () => {
                        await store.resolveConflict(c.id, 'loser');
                        toast('已改回另一方写入的值', 'success');
                      }}
                    >
                      改用这个
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
          <p className="panel-tip">
            无论选哪一边，两条操作都完整保留在修改记录里，事后仍可查阅与回溯。
          </p>
        </div>
      )}
    </div>
  );
}
