import type { ImageAsset } from '../core/assets';

interface Props {
  asset: ImageAsset | null;
  name: string;
  size?: number;
  className?: string;
}

/** 头像展示：有图用图，没图用昵称首字，避免空白圆圈 */
export function Avatar({ asset, name, size = 28, className = '' }: Props) {
  const initial = (name || '我').trim().slice(0, 1).toUpperCase() || '我';
  if (asset) {
    return (
      <img
        className={`avatar ${className}`}
        src={asset.dataUrl}
        alt={name}
        width={size}
        height={size}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      className={`avatar avatar-fallback ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      aria-label={name}
    >
      {initial}
    </span>
  );
}
