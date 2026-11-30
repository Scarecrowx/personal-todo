import { useEffect, useRef, useState } from 'react';

/**
 * 应用内文本输入对话框。
 *
 * 为什么不用 window.prompt：Electron 的渲染进程不实现 prompt()，
 * 沙箱 iframe 里也会被拦截，调用后既不显示也不返回，表现为「点加号没反应」。
 */
export interface AskOptions {
  title: string;
  label?: string;
  placeholder?: string;
  value?: string;
  confirmText?: string;
  hint?: string;
  /** 可选的预设颜色，选中后随结果一起返回 */
  colors?: string[];
  /** 打开时预选的颜色（重命名时保持原色） */
  initialColor?: string;
  /** 最大字符数，默认 20（清单与分组名都按 20 字限制） */
  maxLength?: number;
}

export interface AskResult {
  text: string;
  color?: string;
}

interface Pending extends AskOptions {
  resolve: (v: AskResult | null) => void;
}

let queue: Pending[] = [];
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

/** 打开对话框并等待输入；取消返回 null */
export function askText(opts: AskOptions): Promise<AskResult | null> {
  return new Promise((resolve) => {
    queue = [...queue, { ...opts, resolve }];
    emit();
  });
}

export function PromptHost() {
  const [, tick] = useState(0);
  const [text, setText] = useState('');
  const [color, setColor] = useState<string | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);

  const cur = queue[0] || null;

  useEffect(() => {
    if (!cur) return;
    setText(cur.value || '');
    setColor(cur.initialColor || (cur.colors && cur.colors.length ? cur.colors[0] : undefined));
    const t = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 30);
    return () => clearTimeout(t);
  }, [cur]);

  if (!cur) return null;

  const limit = cur.maxLength ?? 20;

  const finish = (v: AskResult | null) => {
    cur.resolve(v);
    queue = queue.slice(1);
    emit();
  };

  const submit = () => {
    const t = text.trim();
    if (!t) {
      inputRef.current?.focus();
      return;
    }
    finish({ text: t, color });
  };

  return (
    <div className="modal-mask prompt-mask" onClick={() => finish(null)}>
      <div
        className="prompt-card"
        role="dialog"
        aria-modal="true"
        aria-label={cur.title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="prompt-title">{cur.title}</div>
        {cur.label && <div className="prompt-label">{cur.label}</div>}
        <input
          ref={inputRef}
          className="prompt-input"
          value={text}
          maxLength={limit}
          placeholder={cur.placeholder}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              finish(null);
            }
          }}
        />
        <div className={`prompt-counter ${text.length >= limit ? 'full' : ''}`}>
          {text.length}/{limit}
        </div>
        {cur.colors && cur.colors.length > 0 && (
          <div className="prompt-colors">
            {cur.colors.map((c) => (
              <button
                key={c}
                className={`color-dot ${color === c ? 'on' : ''}`}
                style={{ background: c }}
                title={`选择颜色 ${c}`}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        )}
        {cur.hint && <div className="prompt-hint">{cur.hint}</div>}
        <div className="prompt-actions">
          <button className="btn" onClick={() => finish(null)}>
            取消
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={!text.trim()}>
            {cur.confirmText || '确定'}
          </button>
        </div>
      </div>
    </div>
  );
}
