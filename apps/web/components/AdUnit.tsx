'use client';

import { useEffect, useRef } from 'react';
import type { ResolvedAd } from '@cncopy/db';

/**
 * 广告位组件(依据 §24.4 / §24.5):
 * - 只渲染 INTERNAL/IMAGE 广告,reserved_height 预留高度避免 CLS;
 * - 点击走平台跳转以记录 click 事件;
 * - 客户端用 IntersectionObserver 在广告 ≥50% 可见且持续 ≥1s 时上报一次 viewable。
 */
export default function AdUnit({ ad }: { ad: ResolvedAd }) {
  const height = ad.reservedHeight ?? 90;
  const containerRef = useRef<HTMLDivElement>(null);
  const firedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  return (
    <div
      ref={containerRef}
      className="my-4 flex items-center justify-center overflow-hidden"
      style={{ height }}
      aria-label="推广"
    >
      {ad.targetUrl ? (
        <a
          href={`/go/ad/${ad.placementId}`}
          rel="sponsored noopener"
          className="block h-full"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={ad.imageUrl}
            alt={ad.alt}
            className="h-full max-w-full object-contain"
          />
        </a>
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={ad.imageUrl}
          alt={ad.alt}
          className="h-full max-w-full object-contain"
        />
      )}
    </div>
  );
}