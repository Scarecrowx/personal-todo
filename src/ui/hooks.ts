import { useSyncExternalStore } from 'react';
import { store } from '../core/store';
import type { AppState } from '../core/store';

/** 订阅仓库；返回值随 version 变化触发重渲染 */
export function useAppState(): AppState {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store.state;
}

export function useToday(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function formatTime(ts?: number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? `${p(d.getHours())}:${p(d.getMinutes())}`
    : `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 截止日期的自然语言显示 */
export function formatDue(due?: string | null, time?: string | null): string {
  if (!due) return '';
  const today = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const t = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
  const tomorrow = new Date(today.getTime() + 86400000);
  const tm = `${tomorrow.getFullYear()}-${p(tomorrow.getMonth() + 1)}-${p(tomorrow.getDate())}`;
  let label = due;
  if (due === t) label = '今天';
  else if (due === tm) label = '明天';
  else label = `${Number(due.slice(5, 7))}月${Number(due.slice(8, 10))}日`;
  return time ? `${label} ${time}` : label;
}

export function isOverdue(due?: string | null, time?: string | null, completed?: boolean): boolean {
  if (!due || completed) return false;
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  if (due < today) return true;
  if (due > today) return false;
  if (!time) return false;
  return `${p(now.getHours())}:${p(now.getMinutes())}` > time;
}
