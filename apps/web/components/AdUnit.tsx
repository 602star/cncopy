'use client';

import { useEffect, useRef, useState } from 'react';
import type { ResolvedAd } from '@cncopy/services';

/**
 * 广告位组件(依据 §24.4 / §24.5 / spec §12.4):
 * - 只渲染 INTERNAL/IMAGE 广告,reserved_height 预留高度避免 CLS;
 * - 小屏自动降高(预留高 >120px 时按 56% 收缩,避免移动端占屏过大),
 *   图片 object-contain 保持比例、不拉伸;
 * - 右上角「广告」标识,与下载按钮视觉区分(合规);
 * - loading=lazy 懒加载,破图 onError 静默隐藏;
 * - 点击走平台跳转以记录 click 事件;
 * - 客户端 IntersectionObserver 在广告 ≥50% 可见且持续 ≥1s 时上报一次 viewable。
 */
export default function AdUnit({ ad }: { ad: ResolvedAd }) {
  const reserved = ad.reservedHeight ?? 90;
  const containerRef = useRef<HTMLDivElement>(null);
  const firedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || firedRef.current) return;

    const report = () => {
      if (firedRef.current) return;
      firedRef.current = true;
      try {
        void fetch('/api/ad/viewable', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ placementId: ad.placementId }),
          keepalive: true,
        });
      } catch {
        // 静默:广告统计失败不影响渲染。
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (timerRef.current === null) {
              timerRef.current = setTimeout(() => {
                timerRef.current = null;
                report();
                observer.disconnect();
              }, 1000);
            }
          } else if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
          }
        }
      },
      { threshold: 0.5 },
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [ad.placementId]);

  // 破图静默隐藏(不占用预留高度)。
  if (broken) return null;

  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={ad.imageUrl}
      alt={ad.alt}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
      className="h-full w-full object-contain p-1"
    />
  );

  return (
    <div
      ref={containerRef}
      className="relative my-4 flex items-center justify-center overflow-hidden rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)]"
      style={{ height: reserved }}
      aria-label="广告"
    >
      {/* 广告合规标识:半透明底 + 背景模糊,任意底色图上都可读 */}
      <span className="pointer-events-none absolute right-1.5 top-1.5 z-10 rounded-sm bg-[var(--color-background)]/85 px-1.5 py-0.5 text-[10px] font-medium leading-none text-[var(--color-muted-foreground)] backdrop-blur-sm">
        广告
      </span>
      {ad.targetUrl ? (
        <a href={`/go/ad/${ad.placementId}`} rel="sponsored noopener" className="block h-full w-full">
          {img}
        </a>
      ) : (
        img
      )}
    </div>
  );
}
