'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Badge, Button, EmptyState, Pagination } from '@cncopy/ui';

export interface ReleaseListItem {
  id: number;
  tag: string;
  name: string | null;
  body?: string | null;
  publishedAt: string | null;
  issueNote?:string|null;
  prerelease: boolean;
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

const PAGE_SIZE = 10;

/**
 * 更新日志列表:客户端搜索 + 分页。
 * SSR 首屏(mounted=false)渲染全量链接供搜索引擎抓取;水合后启用分页增强。
 */
export default function ReleasesClient({ releases }: { releases: ReleaseListItem[] }) {
  const [mounted, setMounted] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [compareOpen, setCompareOpen] = useState(false);
  const [fromTag, setFromTag] = useState(releases[Math.min(2, Math.max(0, releases.length - 1))]?.tag ?? '');
  const [toTag, setToTag] = useState(releases[0]?.tag ?? '');

  const comparedReleases = useMemo(() => {
    if (!compareOpen || releases.length < 2) return [];
    const fromIdx = releases.findIndex((r) => r.tag === fromTag);
    const toIdx = releases.findIndex((r) => r.tag === toTag);
    if (fromIdx === -1 || toIdx === -1) return [];
    // releases 按发布时间倒序：index 越小越新
    const start = Math.min(fromIdx, toIdx);
    const end = Math.max(fromIdx, toIdx);
    if (start === end) return [releases[start]!];
    // 不包含旧基线本身，只展示「升级后新增的变更」
    return releases.slice(start, end);
  }, [compareOpen, releases, fromTag, toTag]);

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
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <input
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜索版本号 / 名称"
            className="w-64 border-2 border-[var(--color-foreground)] bg-[var(--color-background)] px-3 py-2 font-data text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none"
          />
          <span className="font-data text-xs text-[var(--color-muted-foreground)]">{filtered.length} 个版本</span>
        </div>
        {releases.length >= 2 ? (
          <Button
            variant={compareOpen ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setCompareOpen((v) => !v)}
          >
            {compareOpen ? '收起跨版本对比' : '跨版本升级对比'}
          </Button>
        ) : null}
      </div>

      {compareOpen && releases.length >= 2 ? (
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
              {releases.map((r) => (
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
              {releases.map((r) => (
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
                      {r.issueNote&&<Badge variant="warning">建议暂缓升级</Badge>} {r.prerelease ? <Badge variant="warning">预发布</Badge> : null}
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
        </section>
      ) : null}

      {mounted && filtered.length === 0 ? (
        <EmptyState
          title={releases.length === 0 ? '暂无版本记录' : '未找到匹配的版本'}
          description={
            query.trim()
              ? `没有与「${query.trim()}」匹配的版本。`
              : '该软件暂无更新日志。'
          }
          action={
            query.trim() ? (
              <Button variant="secondary" size="sm" onClick={() => onQueryChange('')}>
                清空搜索
              </Button>
            ) : undefined
          }
        />
      ) : (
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
                  {r.issueNote&&<Badge variant="warning">建议暂缓升级</Badge>} {r.prerelease ? <Badge variant="warning">预发布</Badge> : null}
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
      )}

      {mounted && (
        <Pagination
          current={safePage}
          total={filtered.length}
          pageSize={PAGE_SIZE}
          onChange={setPage}
          className="mt-8"
        />
      )}
    </div>
  );
}
