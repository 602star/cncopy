'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/**
 * 极轻前台页面访问上报组件（0 阻塞渲染、StrictMode 去重、优先 sendBeacon）。
 */
export default function PageViewTracker() {
  const pathname = usePathname();
  const lastReportedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!pathname) return;
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const key = `${pathname}${search}`;
    if (lastReportedRef.current === key) return;
    lastReportedRef.current = key;

    const params = new URLSearchParams(search);
    const payload = JSON.stringify({
      path: pathname,
      referrer: typeof document !== 'undefined' ? document.referrer : '',
      utmSource: params.get('utm_source') ?? undefined,
      utmCampaign: params.get('utm_campaign') ?? undefined,
    });

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        const blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon('/api/analytics/pv', blob)) return;
      }
      void fetch('/api/analytics/pv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    } catch {
      // 上报失败静默忽略。
    }
  }, [pathname]);

  return null;
}
