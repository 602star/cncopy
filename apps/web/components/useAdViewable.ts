import { useEffect, useRef } from 'react';

export function useAdViewable<T extends HTMLElement>(placementId: number, broken: boolean) {
  const containerRef = useRef<T>(null);
  const firedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (broken || !el || firedRef.current || typeof IntersectionObserver === 'undefined') return;

    const report = () => {
      if (firedRef.current) return;
      firedRef.current = true;
      try {
        void fetch('/api/ad/viewable', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ placementId }),
          keepalive: true,
        }).catch(() => {});
      } catch {
        // 静默:广告统计失败不影响渲染。
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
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
      timerRef.current = null;
    };
  }, [placementId, broken]);

  return containerRef;
}
