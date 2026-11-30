/**
 * 头像等图片资源的本地存储与处理。
 *
 * 尺寸与格式限制对齐 Microsoft 365 / Teams 的个人头像规范：
 *   - 文件 ≤ 4 MB
 *   - 格式 JPG / PNG / GIF
 *   - 建议 1:1 方形、648 × 648 px（4000×4000 也能传，但客户端最终按 648 展示）
 *   - 最小 200 × 200 px（低于该尺寸会明显发虚）
 * 我们在此基础上再做一步：上传后统一裁成方形并缩到 ≤648，压成 JPEG，
 * 既符合上游规范，也避免把几 MB 的原图塞进本地库和同步链路。
 */

export const AVATAR_LIMITS = {
  maxBytes: 4 * 1024 * 1024,
  minSide: 200,
  target: 648,
  accept: ['image/jpeg', 'image/png', 'image/gif'],
  acceptAttr: 'image/jpeg,image/png,image/gif',
} as const;

export interface ImageAsset {
  id: string;
  kind: 'avatar';
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
  mime: string;
  createdAt: number;
  /** 原始文件名与原始尺寸，用于在历史里辨认 */
  originName: string;
  originWidth: number;
  originHeight: number;
}

export interface AvatarPick {
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
  cropped: boolean;
  originWidth: number;
  originHeight: number;
  originName: string;
}

export class AvatarError extends Error {}

function kb(n: number): string {
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(2)} MB` : `${Math.round(n / 1024)} KB`;
}

function extOk(file: File): boolean {
  if ((AVATAR_LIMITS.accept as readonly string[]).includes(file.type)) return true;
  // 部分系统把 jpg 报成 image/jpg 或给空 type，退回看扩展名
  return /\.(jpe?g|png|gif)$/i.test(file.name);
}

async function decode(file: File): Promise<{ w: number; h: number; draw: (ctx: CanvasRenderingContext2D, args: number[]) => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      return {
        w: bmp.width,
        h: bmp.height,
        draw: (ctx, [ox, oy, ow, oh, w, h]) => {
          ctx.drawImage(bmp, ox, oy, ow, oh, 0, 0, w, h);
          bmp.close?.();
        },
      };
    } catch {
      /* 落到 <img> 分支 */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new AvatarError('图片无法解码，文件可能已损坏'));
      el.src = url;
    });
    return {
      w: img.naturalWidth,
      h: img.naturalHeight,
      draw: (ctx, [ox, oy, ow, oh, w, h]) => ctx.drawImage(img, ox, oy, ow, oh, 0, 0, w, h),
    };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
}

/**
 * 校验并处理头像文件。任何不合规都抛出带具体原因的 AvatarError，
 * 错误文案直接可以展示给用户，不要在外面再包一层「上传失败」。
 */
export async function processAvatar(file: File): Promise<AvatarPick> {
  if (!extOk(file)) {
    throw new AvatarError(`不支持的格式「${file.type || file.name}」，请使用 JPG、PNG 或 GIF`);
  }
  if (file.size > AVATAR_LIMITS.maxBytes) {
    throw new AvatarError(`图片 ${kb(file.size)}，超过 4 MB 上限，请压缩后再选`);
  }
  if (file.size === 0) {
    throw new AvatarError('文件是空的，请重新选择');
  }

  const meta = await decode(file);
  if (!meta.w || !meta.h) throw new AvatarError('读不到图片尺寸，请换一张图');
  if (Math.min(meta.w, meta.h) < AVATAR_LIMITS.minSide) {
    throw new AvatarError(
      `图片 ${meta.w}×${meta.h} 太小，短边至少要 ${AVATAR_LIMITS.minSide}px，建议 ${AVATAR_LIMITS.target}×${AVATAR_LIMITS.target}px`,
    );
  }

  // 居中方形裁剪：取短边，模拟 Microsoft 圆形头像框的视觉效果
  const side = Math.min(meta.w, meta.h);
  const ox = Math.floor((meta.w - side) / 2);
  const oy = Math.floor((meta.h - side) / 2);
  const out = Math.min(AVATAR_LIMITS.target, side);

  const canvas = document.createElement('canvas');
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new AvatarError('当前环境无法处理图片（Canvas 不可用）');
  // 透明 PNG 转 JPEG 会变黑，先铺白底
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out, out);
  ctx.imageSmoothingQuality = 'high';
  meta.draw(ctx, [ox, oy, side, side, out, out]);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  const bytes = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4);

  return {
    dataUrl,
    width: out,
    height: out,
    bytes,
    cropped: side !== meta.w || side !== meta.h,
    originWidth: meta.w,
    originHeight: meta.h,
    originName: file.name,
  };
}
