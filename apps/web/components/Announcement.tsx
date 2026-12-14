'use client';
import { useEffect, useState } from 'react';
import type { ResolvedSite } from '@cncopy/site-config';

export default function Announcement({
  siteId,
  notice,
}: {
  siteId: number;
  notice: NonNullable<ResolvedSite['announcement']>;
}) {
  const [shown, setShown] = useState(false);
  const key = 'cncopy-notice-' + siteId;
  const version = JSON.stringify(notice);
  useEffect(() => {
    try {
      if (localStorage.getItem(key) === version) {
        setShown(false);
        return;
      }
    } catch {
      /* 隐私模式下仍可关闭本页公告。 */
    }
    const start = notice.start ? Date.parse(notice.start) : 0;
    const end = notice.end ? Date.parse(notice.end) : Infinity;
    let timer: number;
    function refresh() {
      const now = Date.now();
      setShown(now >= start && now < end);
      const next = now < start ? start : end;
      if (Number.isFinite(next) && next > now)
        timer = window.setTimeout(refresh, Math.min(next - now, 2147483647));
    }
    refresh();
    return () => clearTimeout(timer);
  }, [key, version, notice.start, notice.end]);

  if (!shown) return null;
  return (
    <aside
      aria-label="站点公告"
      className="flex items-center justify-center gap-4 bg-[var(--color-primary)] px-4 py-2 text-sm text-[var(--color-primary-foreground)]"
    >
      <span className="min-w-0 break-words">
        {notice.url && /^https?:\/\//i.test(notice.url) ? (
          <a className="underline underline-offset-4" href={notice.url}>
            {notice.text}
          </a>
        ) : (
          notice.text
        )}
      </span>
      <button
        aria-label="关闭公告"
        className="p-1"
        onClick={() => {
          setShown(false);
          try {
            localStorage.setItem(key, version);
          } catch {
            /* 当前页面有效 */
          }
        }}
      >
        ✕
      </button>
    </aside>
  );
}
