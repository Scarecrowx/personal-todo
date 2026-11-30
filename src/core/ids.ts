/**
 * ID 与混合逻辑时钟（HLC）。
 *
 * 为什么不用 Date.now() 排序：多台设备的系统时间可能相差几分钟，
 * 直接用墙上时间会让「先发生的修改」排在后面，产生莫名其妙的覆盖。
 * HLC = 物理毫秒 + 计数器，既能近似真实时间，又能保证因果单调。
 */

const B32 = '0123456789abcdefghjkmnpqrstvwxyz';

/** 26 位、时间有序的 ID（ULID 风格，足够 MVP 使用） */
export function newId(): string {
  const t = Date.now();
  let out = '';
  let n = t;
  for (let i = 0; i < 10; i++) {
    out = B32[n % 32] + out;
    n = Math.floor(n / 32);
  }
  for (let i = 0; i < 16; i++) {
    out += B32[Math.floor(Math.random() * 32)];
  }
  return out;
}

/** 设备 ID：一次生成、长期复用，写入 origin 用于冲突归因 */
export function newDeviceId(): string {
  return 'dev-' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
}

const T_WIDTH = 13;
const C_WIDTH = 6;

export function formatHlc(t: number, c: number): string {
  return `${t.toString(16).padStart(T_WIDTH, '0')}-${c.toString(16).padStart(C_WIDTH, '0')}`;
}

export function parseHlc(hlc: string): { t: number; c: number } {
  const [ts, cs] = hlc.split('-');
  return { t: parseInt(ts, 16) || 0, c: parseInt(cs, 16) || 0 };
}

/** 字符串字典序比较 HLC；-1 表示 a 早于 b */
export function cmpHlc(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export class HybridClock {
  private t = 0;
  private c = 0;

  constructor(initial?: string) {
    if (initial) {
      const p = parseHlc(initial);
      this.t = p.t;
      this.c = p.c;
    }
  }

  /** 本地发生一次事件 */
  now(): string {
    const wall = Date.now();
    if (wall > this.t) {
      this.t = wall;
      this.c = 0;
    } else {
      this.c += 1;
    }
    return this.serialize();
  }

  /** 收到远端事件时推进本机时钟，保证后续本地事件排在它之后 */
  observe(remote: string): void {
    const r = parseHlc(remote);
    const wall = Date.now();
    const t = Math.max(this.t, r.t, wall);
    if (t === this.t && t === r.t) {
      this.c = Math.max(this.c, r.c) + 1;
    } else if (t === this.t) {
      this.c += 1;
    } else if (t === r.t) {
      this.c = r.c + 1;
    } else {
      this.c = 0;
    }
    this.t = t;
  }

  current(): string {
    return this.serialize();
  }

  private serialize(): string {
    return formatHlc(this.t, this.c);
  }
}
