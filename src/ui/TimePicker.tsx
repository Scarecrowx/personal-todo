import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from './Icon';

/**
 * 截止时间控件，与 DatePicker 同一套观感（参考 Windows 11 / Microsoft To Do 的时间选择）。
 *
 * 1) 行内是「时 : 分」两个数字段：点进去直接敲数字（两位自动跳下一段），↑↓ 加减、
 *    →/← 换段、Enter 确认、Esc 还原；只填一半就离开会自动还原。
 * 2) 右侧箭头打开浮层：左列小时、右列分钟，各自滚动，选中项高亮并自动滚到中间；
 *    底部有 09:00 / 12:00 / 18:00 / 清除 快捷项。
 *
 * 浮层用 position: fixed 并按视口夹边（详情栏是滚动容器，绝对定位会被裁掉）。
 */

interface Props {
  /** HH:MM；null 表示没有设置时间 */
  value: string | null;
  onChange: (next: string | null) => void;
}

type Part = 'h' | 'mi';

const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

function parse(v: string | null): { h: number; mi: number } | null {
  const hit = /^(\d{1,2}):(\d{2})$/.exec(v || '');
  if (!hit) return null;
  const h = Number(hit[1]);
  const mi = Number(hit[2]);
  if (!Number.isFinite(h) || !Number.isFinite(mi) || h > 23 || mi > 59) return null;
  return { h, mi };
}

const keyOf = (h: number, mi: number) => `${pad(h)}:${pad(mi)}`;

export function TimePicker({ value, onChange }: Props) {
  const current = parse(value);
  const [parts, setParts] = useState({
    h: current ? pad(current.h) : '',
    mi: current ? pad(current.mi) : '',
  });
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [cursor, setCursor] = useState<Part>('h');
  /** 浮层里的草稿：两列各点一次只落一条记录，而不是点一小时就写一条 */
  const [draft, setDraft] = useState<{ h: number; mi: number } | null>(null);

  const committedRef = useRef<string | null>(value);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const segRefs = useRef<Record<Part, HTMLInputElement | null>>({ h: null, mi: null });
  /** Esc / 关浮层时先把 blur 的自动提交挡掉 */
  const skipBlurRef = useRef(false);
  const hourListRef = useRef<HTMLDivElement | null>(null);
  const minListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    committedRef.current = value;
    const c = parse(value);
    setParts({ h: c ? pad(c.h) : '', mi: c ? pad(c.mi) : '' });
  }, [value]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      const w = Math.min(248, window.innerWidth - 16);
      const h = 300;
      const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
      let top = r.bottom + 6;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
      setPos({ left, top });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  // 打开时把选中项滚到两列中间
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = parse(value);
    const h = draft?.h ?? anchor?.h ?? 9;
    const mi = draft?.mi ?? anchor?.mi ?? 0;
    for (const [ref, idx] of [
      [hourListRef, h],
      [minListRef, mi],
    ] as const) {
      const box = ref.current;
      const el = box?.children[idx] as HTMLElement | undefined;
      if (box && el) box.scrollTop = el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2;
    }
    // 只在打开那一刻定位，之后用户自己滚
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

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

  /** 两段都合法才落库 */
  function commitParts(next: { h: string; mi: string }) {
    if (next.h.length === 0 || next.mi.length === 0) return;
    const h = Number(next.h);
    const mi = Number(next.mi);
    if (!Number.isFinite(h) || !Number.isFinite(mi) || h > 23 || mi > 59) return;
    const key = keyOf(h, mi);
    if (key === committedRef.current) return;
    committedRef.current = key;
    onChange(key);
  }

  function setPart(p: Part, raw: string) {
    const v = raw.replace(/[^\d]/g, '').slice(0, 2);
    const next = { ...parts, [p]: v };
    setParts(next);
    // 两位打满自动跳下一段，像 Fluent 那样一路打下去
    if (v.length === 2 && p === 'h') {
      setCursor('mi');
      segRefs.current.mi?.focus();
      segRefs.current.mi?.select();
    }
    // 打字期间只改草稿，等 Enter / 失焦 / ✓ 才落库，Esc 才真的能撤销
  }

  function bump(p: Part, step: number) {
    const base = {
      h: Number(parts.h) || (parse(value)?.h ?? 9),
      mi: Number(parts.mi) || 0,
    };
    let h = base.h;
    let mi = base.mi;
    if (p === 'h') {
      h = (h + step + 24) % 24;
    } else {
      mi = (mi + step + 60) % 60;
    }
    const next = { h: pad(h), mi: pad(mi) };
    setParts(next);
    commitParts(next);
  }

  function revert() {
    const c = parse(value);
    setParts({ h: c ? pad(c.h) : '', mi: c ? pad(c.mi) : '' });
  }

  /** Esc：还原并失焦，跳过 blur 的自动提交 */
  function escRevert(el: HTMLInputElement) {
    skipBlurRef.current = true;
    revert();
    el.blur();
    window.setTimeout(() => {
      skipBlurRef.current = false;
    }, 400);
  }

  function onSegBlur(e: React.FocusEvent<HTMLInputElement>) {
    const next = e.relatedTarget as Node | null;
    if (next && groupRef.current?.contains(next)) return;
    if (skipBlurRef.current) {
      skipBlurRef.current = false;
      return;
    }
    const h = Number(parts.h);
    const mi = Number(parts.mi);
    const valid = parts.h.length > 0 && parts.mi.length > 0 && h <= 23 && mi <= 59;
    if (!valid) revert();
    else commitParts(parts);
  }

  /** 打开浮层：以当前值（或默认 09:00）作为草稿 */
  function openPop() {
    const c = parse(value);
    setDraft(c ?? { h: 9, mi: 0 });
    setOpen(true);
  }

  /** 点小时 / 分钟：先改草稿；分钟点完就收工提交（两列各点一次 = 一条记录） */
  function pickPart(p: Part, n: number) {
    const base = draft ?? parse(value) ?? { h: 9, mi: 0 };
    const next = p === 'h' ? { ...base, h: n } : { ...base, mi: n };
    setDraft(next);
    if (p === 'mi') finish(next);
  }

  function finish(next: { h: number; mi: number }) {
    setOpen(false);
    setDraft(null);
    const key = keyOf(next.h, next.mi);
    if (key === committedRef.current) return;
    committedRef.current = key;
    onChange(key);
  }

  /** 关浮层时把草稿也提交掉：只点了小时就关，也算改过 */
  function closePop() {
    const d = draft;
    setOpen(false);
    setDraft(null);
    if (!d) return;
    const key = keyOf(d.h, d.mi);
    if (key === committedRef.current) return;
    committedRef.current = key;
    onChange(key);
  }

  const cur = draft ?? parse(value);
  const dirty =
    parts.h.length > 0 &&
    parts.mi.length > 0 &&
    keyOf(Number(parts.h), Number(parts.mi)) !== (value || '');

  return (
    <div className="time-field" ref={anchorRef}>
      <div className={`time-seg-group ${open ? 'open' : ''}`} ref={groupRef}>
        <input
          ref={(el) => {
            segRefs.current.h = el;
          }}
          className="time-seg h"
          inputMode="numeric"
          aria-label="时"
          placeholder="HH"
          value={parts.h}
          onFocus={(e) => {
            setCursor('h');
            e.currentTarget.select();
          }}
          onChange={(e) => setPart('h', e.target.value)}
          onBlur={onSegBlur}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              bump('h', 1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              bump('h', -1);
            } else if (e.key === 'Enter') {
              commitParts(parts);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              escRevert(e.currentTarget);
            } else if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === parts.h.length) {
              e.preventDefault();
              segRefs.current.mi?.focus();
            }
          }}
        />
        <span className="time-sep">:</span>
        <input
          ref={(el) => {
            segRefs.current.mi = el;
          }}
          className="time-seg mi"
          inputMode="numeric"
          aria-label="分"
          placeholder="MM"
          value={parts.mi}
          onFocus={(e) => {
            setCursor('mi');
            e.currentTarget.select();
          }}
          onChange={(e) => setPart('mi', e.target.value)}
          onBlur={onSegBlur}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              bump('mi', 1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              bump('mi', -1);
            } else if (e.key === 'Enter') {
              commitParts(parts);
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              escRevert(e.currentTarget);
            } else if (e.key === 'ArrowLeft' && e.currentTarget.selectionStart === 0) {
              e.preventDefault();
              segRefs.current.h?.focus();
            }
          }}
        />
      </div>

      {dirty && (
        <button
          className="icon-btn date-ok"
          title="确认这个时间（Enter）"
          onClick={() => commitParts(parts)}
        >
          <Icon name="check" size={14} />
        </button>
      )}

      <button
        className={`icon-btn time-trigger ${open ? 'on' : ''}`}
        title="打开时间选择"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-cursor={cursor}
        onClick={() => (open ? closePop() : openPop())}
      >
        <Icon name="chevron-down" size={15} />
      </button>

      {open && (
        <div
          className="dp-pop tp-pop"
          ref={popRef}
          style={{ left: pos.left, top: pos.top }}
          role="dialog"
          aria-label="选择截止时间"
        >
          <div className="tp-head">
            <Icon name="clock" size={14} />
            <span className="tp-title">
              {cur ? `${pad(cur.h)} : ${pad(cur.mi)}` : '未设置时间'}
            </span>
          </div>
          <div className="tp-cols">
            <div className="tp-col">
              <div className="tp-col-head">时</div>
              <div className="tp-list" ref={hourListRef}>
                {HOURS.map((h) => (
                  <button
                    key={h}
                    className={`tp-item ${cur?.h === h ? 'sel' : ''}`}
                    onClick={() => pickPart('h', h)}
                  >
                    {pad(h)}
                  </button>
                ))}
              </div>
            </div>
            <div className="tp-col">
              <div className="tp-col-head">分</div>
              <div className="tp-list" ref={minListRef}>
                {MINUTES.map((mi) => (
                  <button
                    key={mi}
                    className={`tp-item ${cur?.mi === mi ? 'sel' : ''}`}
                    onClick={() => pickPart('mi', mi)}
                  >
                    {pad(mi)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="dp-foot">
            <button className="dp-quick" onClick={() => finish({ h: 9, mi: 0 })}>
              09:00
            </button>
            <button className="dp-quick" onClick={() => finish({ h: 12, mi: 0 })}>
              12:00
            </button>
            <button className="dp-quick" onClick={() => finish({ h: 18, mi: 0 })}>
              18:00
            </button>
            {value && (
              <button
                className="dp-quick clear"
                onClick={() => {
                  setOpen(false);
                  setDraft(null);
                  if (committedRef.current === null) return;
                  committedRef.current = null;
                  setParts({ h: '', mi: '' });
                  onChange(null);
                }}
              >
                清除
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
