'use client';
import { useEffect } from 'react';
const inflight = new Map<string, Promise<void>>();
function visit(slug: string): Promise<void> {
  if (inflight.has(slug)) return inflight.get(slug)!;
  const promise = fetch('/api/conversions/visit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug }),
    keepalive: true,
    signal: AbortSignal.timeout(2000),
  })
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => inflight.delete(slug));
  inflight.set(slug, promise);
  return promise;
}
export default function GuideDownloadLink({
  slug,
  enabled,
  available = true,
}: {
  slug: string;
  enabled: boolean;
  available?: boolean;
}) {
  useEffect(() => {
    if (enabled) void visit(slug);
  }, [slug, enabled]);
  const href = enabled
    ? `/go/download?ref=${encodeURIComponent(slug)}`
    : `/download?ref=${encodeURIComponent(slug)}`;
  return (
    <a
      href={available ? href : '/releases'}
      className="btn-hard inline-flex shrink-0 items-center whitespace-nowrap bg-[var(--color-primary)] px-6 py-2.5 text-sm font-semibold text-[var(--color-primary-foreground)] no-underline transition-opacity hover:opacity-90"
    >
      {available ? '立即下载 →' : '查看更新日志 →'}
    </a>
  );
}
