import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

/**
 * 截止日期控件（参考 Microsoft To Do / Fluent 日期选择器）。
 *
 * 两种改法同时保留：
 * 1) 行内的「年 / 月 / 日」三段可以直接点进去用键盘改（数字键输入、↑↓ 加减、Enter 确认、Esc 还原）；
 * 2) 右侧日历按钮打开下拉日历面板，点日期即生效，另有今天 / 明天 / 下周一 / 清除快捷项。
 *
 * 面板用 position: fixed 定位：详情栏本身是 overflow 滚动容器，绝对定位的浮层会被裁掉。
 */

interface Props {
  /** YYYY-MM-DD；null 表示没有截止日期 */
  value: string | null;
  onChange: (next: string | null) => void;
  overdue?: boolean;
}

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

function parse(v: string | null): { y: number; m: number; d: number } | null {
  const hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
  if (!hit) return null;
  const y = Number(hit[1]);
  const m = Number(hit[2]);
  const d = Number(hit[3]);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

/** m 从 1 开始 */
function daysInMonth(y: number, m: number): number {
  return new Date(y, m, 0).getDate();
}

function todayParts() {
  const t = new Date();
  return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() };
}

/** 相对今天偏移 n 天，返回 YYYY-MM-DD */
function shiftDays(n: number): string {
  const t = new Date();
  t.setDate(t.getDate() + n);
  return keyOf(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

/** 下周一（今天就是周一则取 7 天后） */
function nextMonday(): string {
  const t = new Date();
  const delta = (8 - t.getDay()) % 7 || 7;
  return shiftDays(delta);
}

type Part = 'y' | 'm' | 'd';

export function DatePicker({ value, onChange, overdue }: Props) {
  const current = parse(value);
  const [parts, setParts] = useState({
    y: current ? String(current.y) : '',
    m: current ? pad(current.m) : '',
    d: current ? pad(current.d) : '',
  });
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [cursor, setCursor] = useState<Part>('y');
  // 日历当前翻到的月份
  const [view, setView] = useState(() => {
    const c = current || todayParts();
    return { y: c.y, m: c.m };
  });

  /** 上一次真正提交过的日期：blur 与 Enter 常常同时触发，靠它去重 */
  const committedRef = useRef<string | null>(value);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);
  /** Esc 还原时先把 blur 的提交挡掉，否则会把刚被还原掉的旧值又写回去 */
  const skipBlurRef = useRef(false);
  const popRef = useRef<HTMLDivElement | null>(null);
  const segRefs = useRef<Record<Part, HTMLInputElement | null>>({ y: null, m: null, d: null });

  // 外部值变化（同步、切任务）时刷新三段
  useEffect(() => {
    committedRef.current = value;
    const c = parse(value);
    setParts({
      y: c ? String(c.y) : '',
      m: c ? pad(c.m) : '',
      d: c ? pad(c.d) : '',
    });
    if (c) setView({ y: c.y, m: c.m });
  }, [value]);

  // 打开时按触发元素定位，并夹在视口内
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(288, window.innerWidth - 16);
      const h = 356;
      const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
      let top = r.bottom + 6;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
      setPos({ left, top });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  // 点外面 / Esc 关闭
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || anchorRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  /** 三段都合法才落库；不合法就不提交（等用户补完） */
  function commitParts(next: { y: string; m: string; d: string }) {
    const y = Number(next.y);
    const m = Number(next.m);
    const d = Number(next.d);
    if (next.y.length !== 4 || !m || m > 12 || !d) return;
    const dd = Math.min(Math.max(1, d), daysInMonth(y, m));
    const key = keyOf(y, m, dd);
    if (key === committedRef.current) return;
    committedRef.current = key;
    onChange(key);
  }

  function setPart(p: Part, raw: string) {
    const digits = raw.replace(/[^\d]/g, '');
    const max = p === 'y' ? 4 : 2;
    const v = digits.slice(0, max);
    const next = { ...parts, [p]: v };
    setParts(next);
    // 位数填满后自动跳到下一段，像 Fluent 那样一路往下打
    if (v.length === max && p !== 'd') {
      const order: Part[] = ['y', 'm', 'd'];
      const nextPart = order[order.indexOf(p) + 1];
      if (nextPart) {
        setCursor(nextPart);
        segRefs.current[nextPart]?.focus();
        segRefs.current[nextPart]?.select();
      }
    }
    // 打字期间只更新草稿，不落库：交给 Enter / 失焦 / 点 ✓ 确认，
    // 这样 Esc 才真的能撤销，也不会「打到一半」就在历史里留下记录
  }

  /** ↑↓ 加减当前段 */
  function bump(p: Part, step: number) {
    const base = {
      y: Number(parts.y) || todayParts().y,
      m: Number(parts.m) || todayParts().m,
      d: Number(parts.d) || todayParts().d,
    };
    let { y, m, d } = base;
    if (p === 'y') y = Math.min(2200, Math.max(1900, y + step));
    if (p === 'm') {
      m += step;
      if (m < 1) {
        m = 12;
        y -= 1;
      }
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    if (p === 'd') {
      const max = daysInMonth(y, m);
      d += step;
      if (d < 1) d = max;
      if (d > max) d = 1;
    }
    const next = { y: String(y), m: pad(m), d: pad(Math.min(d, daysInMonth(y, m))) };
    setParts(next);
    commitParts(next);
  }

  function pick(key: string | null) {
    setOpen(false);
    if (key === committedRef.current) return;
    committedRef.current = key;
    onChange(key);
  }

  /** 在年/月/日之间跳转不算离开，别在换段时把刚打的半截数据还原掉 */
  function onSegBlur(e: React.FocusEvent<HTMLInputElement>) {
    const next = e.relatedTarget as Node | null;
    if (next && groupRef.current?.contains(next)) return;
    handleBlur();
  }

  /** Esc：还原并失焦（失焦时的自动提交要跳过） */
  function escRevert(el: HTMLInputElement) {
    skipBlurRef.current = true;
    revert();
    el.blur();
    window.setTimeout(() => {
      skipBlurRef.current = false;
    }, 400);
  }

  /** 失焦：填全了就提交，没填全就还原，避免留下一个「半截日期」的假象 */
  function handleBlur() {
    if (skipBlurRef.current) {
      skipBlurRef.current = false;
      return;
    }
    const y = Number(parts.y);
    const m = Number(parts.m);
    const d = Number(parts.d);
    const valid = parts.y.length === 4 && y >= 1900 && m >= 1 && m <= 12 && d >= 1;
    if (!valid) revert();
    else commitParts(parts);
  }

  function revert() {
    const c = parse(value);
    setParts({
      y: c ? String(c.y) : '',
      m: c ? pad(c.m) : '',
      d: c ? pad(c.d) : '',
    });
  }

  const dirty =
    (parts.y ? parts.y.length === 4 : false) &&
    parts.m !== '' &&
    parts.d !== '' &&
    keyOf(Number(parts.y), Number(parts.m), Number(parts.d)) !== (value || '');

  // ---------- 日历格子 ----------
  const first = new Date(view.y, view.m - 1, 1);
  const lead = (first.getDay() + 6) % 7; // 周一开头
  const total = daysInMonth(view.y, view.m);
  const cells: { key: string; day: number; other: boolean }[] = [];
  for (let i = 0; i < lead; i += 1) {
    const d = new Date(view.y, view.m - 1, 1 - (lead - i));
    cells.push({ key: keyOf(d.getFullYear(), d.getMonth() + 1, d.getDate()), day: d.getDate(), other: true });
  }
  for (let i = 1; i <= total; i += 1) {
    cells.push({ key: keyOf(view.y, view.m, i), day: i, other: false });
  }
  while (cells.length % 7 !== 0 || cells.length < 42) {
    const last = cells[cells.length - 1];
    const [ly, lm, ld] = last.key.split('-').map(Number);
    const d = new Date(ly, lm - 1, ld + 1);
    cells.push({ key: keyOf(d.getFullYear(), d.getMonth() + 1, d.getDate()), day: d.getDate(), other: true });
    if (cells.length >= 42) break;
  }

  const todayKey = (() => {
    const t = todayParts();
    return keyOf(t.y, t.m, t.d);
  })();

  const stepMonth = (n: number) => {
    let m = view.m + n;
    let y = view.y;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    if (m > 12) {
      m = 1;
      y += 1;
    }
    setView({ y, m });
  };

  return (
    <div className="date-field" ref={anchorRef}>
      <div
        className={`date-seg-group ${overdue ? 'overdue' : ''} ${open ? 'open' : ''}`}
        ref={groupRef}
      >
        <input
          ref={(el) => {
            segRefs.current.y = el;
          }}
          className="date-seg y"
          inputMode="numeric"
          aria-label="年"
          placeholder="YYYY"
          value={parts.y}
          onFocus={(e) => {
            setCursor('y');
            e.currentTarget.select();
          }}
          onChange={(e) => setPart('y', e.target.value)}
          onBlur={onSegBlur}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              bump('y', 1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              bump('y', -1);
            } else if (e.key === 'Enter') {
              commitParts(parts);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              escRevert(e.currentTarget);
            } else if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === parts.y.length) {
              e.preventDefault();
              segRefs.current.m?.focus();
            }
          }}
        />
        <span className="date-sep">/</span>
        <input
          ref={(el) => {
            segRefs.current.m = el;
          }}
          className="date-seg m"
          inputMode="numeric"
          aria-label="月"
          placeholder="MM"
          value={parts.m}
          onFocus={(e) => {
            setCursor('m');
            e.currentTarget.select();
          }}
          onChange={(e) => setPart('m', e.target.value)}
          onBlur={onSegBlur}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              bump('m', 1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              bump('m', -1);
            } else if (e.key === 'Enter') {
              commitParts(parts);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              escRevert(e.currentTarget);
            } else if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === parts.m.length) {
              e.preventDefault();
              segRefs.current.d?.focus();
            } else if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0) {
              e.preventDefault();
              segRefs.current.y?.focus();
            }
          }}
        />
        <span className="date-sep">/</span>
        <input
          ref={(el) => {
            segRefs.current.d = el;
          }}
          className="date-seg d"
          inputMode="numeric"
          aria-label="日"
          placeholder="DD"
          value={parts.d}
          onFocus={(e) => {
            setCursor('d');
            e.currentTarget.select();
          }}
          onChange={(e) => setPart('d', e.target.value)}
          onBlur={onSegBlur}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              bump('d', 1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              bump('d', -1);
            } else if (e.key === 'Enter') {
              commitParts(parts);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              escRevert(e.currentTarget);
            } else if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0) {
              e.preventDefault();
              segRefs.current.m?.focus();
            }
          }}
        />
      </div>

      {dirty && (
        <button
          className="icon-btn date-ok"
          title="确认这个日期（Enter）"
          onClick={() => commitParts(parts)}
        >
          <Icon name="check" size={14} />
        </button>
      )}

      <button
        className={`icon-btn date-trigger ${open ? 'on' : ''}`}
        title="打开日历选择日期"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-cursor={cursor}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="chevron-down" size={15} />
      </button>

      {open && (
        <div className="dp-pop" ref={popRef} style={{ left: pos.left, top: pos.top }} role="dialog" aria-label="选择截止日期">
          <div className="dp-head">
            <div className="dp-title">
              {view.y} 年 {view.m} 月
            </div>
            <button className="dp-nav" title="上个月" onClick={() => stepMonth(-1)} aria-label="上个月">
              <Icon name="chevron-left" size={16} />
            </button>
            <button className="dp-nav" title="下个月" onClick={() => stepMonth(1)} aria-label="下个月">
              <Icon name="chevron-right" size={16} />
            </button>
          </div>
          <div className="dp-week">
            {WEEK.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="dp-grid">
            {cells.map((c) => (
              <button
                key={c.key}
                className={[
                  'dp-day',
                  c.other ? 'other' : '',
                  c.key === value ? 'sel' : '',
                  c.key === todayKey ? 'today' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => pick(c.key)}
              >
                {c.day}
              </button>
            ))}
          </div>
          <div className="dp-foot">
            <button className="dp-quick" onClick={() => pick(shiftDays(0))}>
              今天
            </button>
            <button className="dp-quick" onClick={() => pick(shiftDays(1))}>
              明天
            </button>
            <button className="dp-quick" onClick={() => pick(nextMonday())}>
              下周一
            </button>
            {value && (
              <button className="dp-quick clear" onClick={() => pick(null)}>
                清除
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
