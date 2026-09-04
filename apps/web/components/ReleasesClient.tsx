'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Badge } from '@cncopy/ui';

export interface ReleaseListItem {
  id: number;
  tag: string;
  name: string | null;
  publishedAt: string | null;
  prerelease: boolean;
}

function formatDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '';
}

const PAGE_SIZE = 10;

/**
 * 更新日志列表:客户端搜索 + 分页。
 * SSR 首屏(mounted=false)渲染全量链接供搜索引擎抓取;水合后启用分页增强。
 */
export default function ReleasesClient({ releases }: { releases: ReleaseListItem[] }) {
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setMounted(true);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return releases;
    return releases.filter((r) => `${r.name ?? ''} ${r.tag}`.toLowerCase().includes(q));
  }, [releases, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = mounted ? filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE) : filtered;

  function onQueryChange(q: string) {
    setQuery(q);
    setPage(1);
  }

  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="搜索版本号 / 名称"
          className="w-64 border-2 border-[var(--color-foreground)] bg-[var(--color-background)] px-3 py-2 font-data text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none"
        />
        <span className="font-data text-xs text-[var(--color-muted-foreground)]">{filtered.length} 个版本</span>
      </div>

      <div className="space-y-3">
        {visible.map((r) => (
          <Link
            key={r.id}
            href={`/releases/${encodeURIComponent(r.tag)}`}
            className="group block border border-[var(--color-border)] bg-[var(--color-card-background)] p-5 no-underline transition-all hover:border-[var(--color-foreground)] hover:shadow-[3px_3px_0_0_var(--color-border)]"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="font-display text-lg font-semibold text-[var(--color-foreground)] transition-colors group-hover:text-[var(--color-primary)]">
                  {r.name ?? r.tag}
                </span>
                {r.prerelease ? <Badge variant="warning">预发布</Badge> : null}
              </div>
              {r.publishedAt && (
                <span className="font-data text-xs text-[var(--color-muted-foreground)]">
                  {formatDate(r.publishedAt)}
                </span>
              )}
            </div>
            <div className="mt-2 flex items-center gap-2 text-sm text-[var(--color-muted-foreground)]">
              <code className="font-data border border-[var(--color-border)] bg-[var(--color-background)] px-1.5 py-0.5 text-xs">{r.tag}</code>
            </div>
          </Link>
        ))}
      </div>

      {mounted && totalPages > 1 && (
        <div className="mt-8 flex items-center justify-center gap-1">
          <button
            onClick={() => setPage(Math.max(1, safePage - 1))}
            disabled={safePage <= 1}
            className="border border-[var(--color-border)] px-3 py-1.5 text-sm text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)] disabled:cursor-not-allowed disabled:opacity-30"
          >
            ‹
          </button>
          {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
            <button
              key={p}
              onClick={() => setPage(p)}
              className={`font-data border px-3 py-1.5 text-sm font-medium transition-all ${
                p === safePage
                  ? 'border-[var(--color-foreground)] bg-[var(--color-foreground)] text-[var(--color-background)]'
                  : 'border-[var(--color-border)] text-[var(--color-muted-foreground)] hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)]'
              }`}
            >
              {p}
            </button>
          ))}
          <button
            onClick={() => setPage(Math.min(totalPages, safePage + 1))}
            disabled={safePage >= totalPages}
            className="border border-[var(--color-border)] px-3 py-1.5 text-sm text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)] disabled:cursor-not-allowed disabled:opacity-30"
          >
            ›
          </button>
        </div>
      )}
    </div>
  );
}
