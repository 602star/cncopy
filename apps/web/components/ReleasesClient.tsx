'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Badge, Button, EmptyState } from '@cncopy/ui';

export interface ReleaseListItem {
  id: number;
  tag: string;
  name: string | null;
  body?: string | null;
  publishedAt: string | null;
  issueNote?: string | null;
  prerelease: boolean;
}

export interface ReleaseTagOption {
  tag: string;
  name: string | null;
}

const BREAKING_RE = /(breaking\s*change|破坏性|不兼容|重大变更|⚠️)/i;

function extractHighlights(body: string | null | undefined): { lines: string[]; hasBreaking: boolean } {
  if (!body) return { lines: [], hasBreaking: false };
  const rawLines = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('<!--'));
  const hasBreaking = rawLines.some((l) => BREAKING_RE.test(l));
  return { lines: rawLines.slice(0, 8), hasBreaking };
}

function formatDate(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '';
}

function buildReleasesHref(page: number, query: string): string {
  const params = new URLSearchParams();
  const q = query.trim();
  if (q) params.set('q', q);
  if (page > 1) params.set('page', String(page));
  const qs = params.toString();
  return qs ? `/releases?${qs}` : '/releases';
}

function buildPageNumbers(current: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(totalPages - 1, current + 1);
  if (left > 2) pages.push('ellipsis');
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

/**
 * 更新日志列表:服务端分页 + 可抓取分页链接 + 按需加载跨版本对比正文。
 */
export default function ReleasesClient({
  releases,
  total,
  page,
  totalPages,
  initialQuery = '',
  tagOptions,
}: {
  releases: ReleaseListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  initialQuery?: string;
  tagOptions: ReleaseTagOption[];
}) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [compareOpen, setCompareOpen] = useState(false);
  const [fromTag, setFromTag] = useState(
    tagOptions[Math.min(2, Math.max(0, tagOptions.length - 1))]?.tag ?? '',
  );
  const [toTag, setToTag] = useState(tagOptions[0]?.tag ?? '');
  const [comparedReleases, setComparedReleases] = useState<ReleaseListItem[]>([]);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  // 展开跨版本对比时按需拉取区间正文，首屏不携带全量正文。
  useEffect(() => {
    if (!compareOpen || tagOptions.length < 2 || !fromTag || !toTag) return;
    let cancelled = false;
    setCompareLoading(true);
    setCompareError(null);
    const params = new URLSearchParams({ from: fromTag, to: toTag });
    fetch(`/api/releases/compare?${params.toString()}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as { releases: ReleaseListItem[] };
      })
      .then((data) => {
        if (!cancelled) setComparedReleases(data.releases ?? []);
      })
      .catch(() => {
        if (!cancelled) setCompareError('对比内容加载失败，请稍后重试。');
      })
      .finally(() => {
        if (!cancelled) setCompareLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [compareOpen, fromTag, toTag, tagOptions.length]);

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    router.push(buildReleasesHref(1, query));
  }

  function clearSearch() {
    setQuery('');
    router.push('/releases');
  }

  const pageNumbers = buildPageNumbers(page, totalPages);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <form onSubmit={submitSearch} className="flex items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索版本号 / 名称"
            className="w-64 border-2 border-[var(--color-foreground)] bg-[var(--color-background)] px-3 py-2 font-data text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none"
          />
          <Button type="submit" variant="secondary" size="sm">
            搜索
          </Button>
          {initialQuery ? (
            <Button type="button" variant="secondary" size="sm" onClick={clearSearch}>
              清空
            </Button>
          ) : null}
          <span className="ml-1 font-data text-xs text-[var(--color-muted-foreground)]">
            {total} 个版本
          </span>
        </form>
        {tagOptions.length >= 2 ? (
          <Button
            variant={compareOpen ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setCompareOpen((v) => !v)}
          >
            {compareOpen ? '收起跨版本对比' : '跨版本升级对比'}
          </Button>
        ) : null}
      </div>

      {compareOpen && tagOptions.length >= 2 ? (
        <section className="mb-8 border-2 border-[var(--color-foreground)] bg-[var(--color-card-background)] p-5">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-data text-xs font-semibold uppercase tracking-widest text-[var(--color-primary)]">
              跨版本变更聚合
            </span>
            <select
              aria-label="当前旧版本"
              value={fromTag}
              onChange={(e) => setFromTag(e.target.value)}
              className="border border-[var(--color-border)] bg-[var(--color-background)] px-2.5 py-1.5 font-data text-xs text-[var(--color-foreground)]"
            >
              {tagOptions.map((r) => (
                <option key={`from-${r.tag}`} value={r.tag}>
                  从 {r.tag}
                </option>
              ))}
            </select>
            <span className="text-xs text-[var(--color-muted-foreground)]">→</span>
            <select
              aria-label="目标新版本"
              value={toTag}
              onChange={(e) => setToTag(e.target.value)}
              className="border border-[var(--color-border)] bg-[var(--color-background)] px-2.5 py-1.5 font-data text-xs text-[var(--color-foreground)]"
            >
              {tagOptions.map((r) => (
                <option key={`to-${r.tag}`} value={r.tag}>
                  升级到 {r.tag}
                </option>
              ))}
            </select>
            <Link
              href={`/download?tag=${encodeURIComponent(toTag)}`}
              className="ml-auto inline-flex items-center bg-[var(--color-primary)] px-3 py-1.5 text-xs font-semibold text-[var(--color-primary-foreground)] no-underline hover:opacity-90"
            >
              下载 {toTag} →
            </Link>
          </div>

          {compareLoading ? (
            <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">正在加载版本对比内容…</p>
          ) : compareError ? (
            <p className="mt-3 text-xs text-[var(--color-danger)]">{compareError}</p>
          ) : (
            <>
              <p className="mt-3 text-xs text-[var(--color-muted-foreground)]">
                共跨越 <strong className="text-[var(--color-foreground)]">{comparedReleases.length}</strong> 个版本更新：
              </p>

              <div className="mt-4 max-h-96 space-y-3 overflow-y-auto pr-1">
                {comparedReleases.map((r) => {
                  const { lines, hasBreaking } = extractHighlights(r.body);
                  return (
                    <div
                      key={`cmp-${r.id}`}
                      className={`border p-3.5 ${
                        hasBreaking
                          ? 'border-[var(--color-danger)] bg-[var(--color-danger-soft)]/30'
                          : 'border-[var(--color-border)] bg-[var(--color-background)]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/releases/${encodeURIComponent(r.tag)}`}
                            className="font-data text-sm font-semibold text-[var(--color-foreground)] hover:text-[var(--color-primary)]"
                          >
                            {r.name ?? r.tag} ({r.tag})
                          </Link>
                          {hasBreaking ? <Badge variant="danger">含破坏性变更</Badge> : null}
                          {r.issueNote && <Badge variant="warning">建议暂缓升级</Badge>}{' '}
                          {r.prerelease ? <Badge variant="warning">预发布</Badge> : null}
                        </div>
                        <span className="font-data text-xs text-[var(--color-muted-foreground)]">
                          {formatDate(r.publishedAt)}
                        </span>
                      </div>
                      {lines.length > 0 ? (
                        <ul className="mt-2 space-y-1 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
                          {lines.map((line, idx) => (
                            <li
                              key={idx}
                              className={BREAKING_RE.test(line) ? 'font-semibold text-[var(--color-danger)]' : ''}
                            >
                              {line}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-xs text-[var(--color-muted-foreground)]">暂无更新说明正文。</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      ) : null}

      {releases.length === 0 ? (
        <EmptyState
          title={total === 0 && !initialQuery ? '暂无版本记录' : '未找到匹配的版本'}
          description={
            initialQuery
              ? `没有与「${initialQuery}」匹配的版本。`
              : '该软件暂无更新日志。'
          }
          action={
            initialQuery ? (
              <Button variant="secondary" size="sm" onClick={clearSearch}>
                清空搜索
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {releases.map((r) => (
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
                  {r.issueNote && <Badge variant="warning">建议暂缓升级</Badge>}{' '}
                  {r.prerelease ? <Badge variant="warning">预发布</Badge> : null}
                </div>
                {r.publishedAt && (
                  <span className="font-data text-xs text-[var(--color-muted-foreground)]">
                    {formatDate(r.publishedAt)}
                  </span>
                )}
              </div>
              <div className="mt-2 flex items-center gap-2 text-sm text-[var(--color-muted-foreground)]">
                <code className="font-data border border-[var(--color-border)] bg-[var(--color-background)] px-1.5 py-0.5 text-xs">
                  {r.tag}
                </code>
              </div>
            </Link>
          ))}
        </div>
      )}

      {totalPages > 1 ? (
        <nav
          aria-label="更新日志分页"
          className="mt-8 flex flex-wrap items-center justify-center gap-1.5 text-sm"
        >
          {page > 1 ? (
            <Link
              href={buildReleasesHref(page - 1, initialQuery)}
              className="border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-1.5 text-[var(--color-foreground)] no-underline transition-colors hover:border-[var(--color-foreground)]"
            >
              上一页
            </Link>
          ) : (
            <span className="border border-[var(--color-border)] px-3 py-1.5 text-[var(--color-muted-foreground)] opacity-50">
              上一页
            </span>
          )}
          {pageNumbers.map((item, idx) =>
            item === 'ellipsis' ? (
              <span key={`e-${idx}`} className="px-2 text-[var(--color-muted-foreground)]">
                …
              </span>
            ) : item === page ? (
              <span
                key={item}
                aria-current="page"
                className="border border-[var(--color-foreground)] bg-[var(--color-foreground)] px-3 py-1.5 font-data font-semibold text-[var(--color-background)]"
              >
                {item}
              </span>
            ) : (
              <Link
                key={item}
                href={buildReleasesHref(item, initialQuery)}
                className="border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-1.5 font-data text-[var(--color-foreground)] no-underline transition-colors hover:border-[var(--color-foreground)]"
              >
                {item}
              </Link>
            ),
          )}
          {page < totalPages ? (
            <Link
              href={buildReleasesHref(page + 1, initialQuery)}
              className="border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-1.5 text-[var(--color-foreground)] no-underline transition-colors hover:border-[var(--color-foreground)]"
            >
              下一页
            </Link>
          ) : (
            <span className="border border-[var(--color-border)] px-3 py-1.5 text-[var(--color-muted-foreground)] opacity-50">
              下一页
            </span>
          )}
        </nav>
      ) : null}
    </div>
  );
}
