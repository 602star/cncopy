'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Badge } from '@cncopy/ui';

interface SearchHit {
  type: 'release' | 'asset' | 'guide' | 'faq';
  title: string;
  snippet: string;
  href: string;
}

const TYPE_LABEL: Record<SearchHit['type'], string> = {
  release: '版本',
  asset: '文件',
  guide: '教程',
  faq: 'FAQ',
};

const TYPE_VARIANT: Record<SearchHit['type'], 'info' | 'success' | 'warning' | 'default'> = {
  release: 'info',
  asset: 'success',
  guide: 'warning',
  faq: 'default',
};

const SUGGESTIONS = ['Windows', 'macOS', '版本', '安装', '常见问题'];

/** 将命中文本中的关键词高亮(不区分大小写)。 */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const lower = text.toLowerCase();
  const ql = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let i = 0;
  let idx = lower.indexOf(ql);
  let key = 0;
  while (idx !== -1) {
    if (idx > i) parts.push(<span key={key++}>{text.slice(i, idx)}</span>);
    parts.push(
      <mark key={key++} className="rounded bg-[var(--color-accent)]/30 px-0.5 text-[var(--color-foreground)]">
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    i = idx + q.length;
    idx = lower.indexOf(ql, i);
  }
  if (i < text.length) parts.push(<span key={key++}>{text.slice(i)}</span>);
  return <>{parts}</>;
}

export default function SearchClient() {
  const router = useRouter();
  const params = useSearchParams();
  const initialQuery = params.get('q') ?? '';

  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<SearchHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(initialQuery.length > 0);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  async function doSearch(q: string) {
    if (!q.trim()) {
      setResults([]);
      setSearched(false);
      setError(null);
      return;
    }
    // 取消上一个未完成的请求，避免旧结果覆盖新结果（竞态）。
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const seq = ++seqRef.current;
    setLoading(true);
    setSearched(true);
    setError(null);
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q.trim())}`, {
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error('search_failed');
      const data = (await res.json()) as { results: SearchHit[] };
      // 仅当仍是最新一次请求时才写入结果，防止过期响应覆盖。
      if (seq === seqRef.current) {
        setResults(data.results ?? []);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError' && seq === seqRef.current) {
        setError('搜索失败，请稍后重试');
        setResults(null);
      }
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }

  // 初始 query(如从 URL 进入)立即检索。
  useEffect(() => {
    if (initialQuery.trim()) void doSearch(initialQuery);
  }, [initialQuery]);

  // 输入防抖。
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (query.trim()) {
        void doSearch(query);
        const sp = new URLSearchParams();
        sp.set('q', query.trim());
        router.replace(`/search?${sp.toString()}`, { scroll: false });
      } else {
        setResults([]);
        setSearched(false);
        router.replace('/search', { scroll: false });
      }
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  return (
    <div>
      <div className="mb-8">
        <div className="relative">
          <svg
            className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--color-muted-foreground)]"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
            />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索版本、下载文件、使用教程或常见问题…"
            autoFocus
            className="w-full border-2 border-[var(--color-foreground)] bg-[var(--color-card-background)] py-3.5 pl-12 pr-4 text-base text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none"
          />
        </div>
      </div>

      {loading && <p className="text-sm text-[var(--color-muted-foreground)]">搜索中…</p>}

      {!loading && error && (
        <div className="border border-[var(--color-danger)] bg-[var(--color-danger-soft)] px-5 py-6 text-center">
          <p className="text-sm text-[var(--color-danger-foreground)]">{error}</p>
          <button
            type="button"
            onClick={() => void doSearch(query)}
            className="mt-4 border border-[var(--color-danger)] px-4 py-1.5 text-sm font-medium text-[var(--color-danger)] transition-colors hover:bg-[var(--color-danger)]/10"
          >
            重试
          </button>
        </div>
      )}

      {!loading && !error && searched && results && (
        <>
          <p className="font-data mb-5 text-xs text-[var(--color-muted-foreground)]">
            找到 {results.length} 条结果
          </p>
          {results.length === 0 ? (
            <div className="border border-[var(--color-border)] bg-[var(--color-card-background)] py-12 text-center">
              <p className="text-[var(--color-muted-foreground)]">
                未找到与「{query.trim()}」相关的内容。
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <span className="text-xs text-[var(--color-muted-foreground)]">试试:</span>
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setQuery(s)}
                    className="border border-[var(--color-border)] px-2.5 py-1 text-xs text-[var(--color-foreground)] transition-colors hover:border-[var(--color-accent)] hover:text-[var(--color-accent)]"
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/download"
                  className="inline-flex items-center bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-[var(--color-primary-foreground)] no-underline transition-opacity hover:opacity-90"
                >
                  前往下载页 →
                </Link>
                <Link
                  href="/guides"
                  className="inline-flex items-center border border-[var(--color-border)] px-4 py-2 text-xs font-medium text-[var(--color-foreground)] no-underline transition-colors hover:border-[var(--color-foreground)]"
                >
                  浏览使用教程
                </Link>
              </div>
            </div>
          ) : (
            <ul className="space-y-3">
              {results.map((hit, i) => (
                <li key={`${hit.type}-${i}`}>
                  <Link
                    href={hit.href}
                    className="group block border border-[var(--color-border)] bg-[var(--color-card-background)] p-5 no-underline transition-all hover:border-[var(--color-foreground)] hover:shadow-[3px_3px_0_0_var(--color-border)]"
                  >
                    <div className="flex items-center gap-2.5">
                      <Badge variant={TYPE_VARIANT[hit.type]}>{TYPE_LABEL[hit.type]}</Badge>
                      <span className="font-semibold text-[var(--color-foreground)] transition-colors group-hover:text-[var(--color-primary)]">
                        <Highlight text={hit.title} query={query} />
                      </span>
                    </div>
                    {hit.snippet && (
                      <p className="mt-2 text-sm leading-relaxed text-[var(--color-muted-foreground)]">
                        <Highlight text={hit.snippet} query={query} />
                      </p>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {!loading && !searched && (
        <p className="py-8 text-center text-sm text-[var(--color-muted-foreground)]">
          输入关键词开始搜索。
        </p>
      )}
    </div>
  );
}
