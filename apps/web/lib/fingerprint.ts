'use client';

let cachedVisitorIdPromise: Promise<string | null> | null = null;

/**
 * 懒加载 FingerprintJS（开源社区版）并在当前页面会话内缓存 visitorId。
 * 仅在用户点击「免费高速直链」时触发，零首屏开销；若浏览器严格拦截则静默回退 null。
 */
export function getBrowserFingerprint(): Promise<string | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (!cachedVisitorIdPromise) {
    cachedVisitorIdPromise = import('@fingerprintjs/fingerprintjs')
      .then((mod) => mod.default.load())
      .then((fp) => fp.get())
      .then((res) => (typeof res.visitorId === 'string' && res.visitorId.length >= 8 ? res.visitorId : null))
      .catch(() => null);
  }
  return cachedVisitorIdPromise;
}
