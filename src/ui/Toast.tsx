import { useEffect, useState } from 'react';

export type ToastKind = 'info' | 'success' | 'error' | 'warn';
export interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

let seq = 0;
let items: ToastItem[] = [];
const listeners = new Set<(list: ToastItem[]) => void>();

function flush() {
  listeners.forEach((l) => l([...items]));
}

export function toast(text: string, kind: ToastKind = 'info', ms = 3200) {
  const item: ToastItem = { id: ++seq, text, kind };
  items = [...items, item];
  flush();
  window.setTimeout(() => {
    items = items.filter((x) => x.id !== item.id);
    flush();
  }, ms);
}

export function Toaster() {
  const [list, setList] = useState<ToastItem[]>(items);
  useEffect(() => {
    listeners.add(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);
  if (!list.length) return null;
  return (
    <div className="toaster">
      {list.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}
