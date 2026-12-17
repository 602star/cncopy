'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { directoryPage } from '@/lib/directory';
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
      <mark
        key={key++}
        className="rounded bg-[var(--color-accent)]/30 px-0.5 text-[var(--color-foreground)]"
      >
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    i = idx + q.length;
    idx = lower.indexOf(ql, i);
  }
  if (i < text.length) parts.push(<span key={key++}>{text.slice(i)}</span>);
  return <>{parts}</>;
}

type Catalog=ReturnType<typeof directoryPage>;

export default function SearchClient({
  catalog,
  guides = [],
}: {
  catalog?:Catalog;
  guides?: { slug: string; title: string }[];
}) {
  const params = useSearchParams();
  const initialQuery = params.get('q') ?? '';

  const [query, setQuery] = useState(initialQuery);
  const term = query.trim().toLowerCase();
  const [group, setGroup] = useState('');
  const [popular, setPopular] = useState(false);
  const [catalogPage,setCatalogPage]=useState(1);
  const [data,setData]=useState(catalog);
  const [catalogError,setCatalogError]=useState(false);
  const matches=data?.entries??[],groups=data?.groups??[];
  useEffect(()=>setCatalogPage(1),[term,group,popular]);
  useEffect(()=>{
    if(!catalog)return;
    if(!term&&!group&&!popular&&catalogPage===1){setData(catalog);setCatalogError(false);return}
    const ctrl=new AbortController();
    const params=new URLSearchParams({page:String(catalogPage),q:term,group,popular:String(popular)});
    const timer=setTimeout(async()=>{
      try{
      const response=await fetch('/api/directory?'+params,{signal:ctrl.signal});
      if(!response.ok)throw new Error();
      const result:Catalog=await response.json();
      if(!ctrl.signal.aborted){setData(result);setCatalogError(false)}
      }catch{if(!ctrl.signal.aborted)setCatalogError(true)}
    },200);
    return ()=>{clearTimeout(timer);ctrl.abort()};
  },[catalog,term,group,popular,catalogPage]);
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
        headers: { 'X-Directory-Match': '0' },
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

  // 地址栏变化时只请求一次，空查询中止前一个搜索。
  useEffect(() => {
    setQuery(initialQuery);
    if (initialQuery.trim()) void doSearch(initialQuery);
    else {
      seqRef.current++;
      abortRef.current?.abort();
      setSearched(false);
      setLoading(false);
      setError(null);
    }
    return () => abortRef.current?.abort();
  }, [initialQuery]);

  // 输入防抖。
  useEffect(() => {
    if (query.trim() === initialQuery) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (query.trim()) {
        const sp = new URLSearchParams();
        sp.set('q', query.trim());
        window.history.replaceState(null, '', `/search?${sp.toString()}`);
      } else {
        setResults([]);
        setSearched(false);
        window.history.replaceState(null, '', '/search');
      }
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, initialQuery]);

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
            maxLength={128}
            aria-label="搜索软件与本站内容"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索软件、标签、版本、文件、教程或常见问题…"
            autoFocus
            className="w-full border-2 border-[var(--color-foreground)] bg-[var(--color-card-background)] py-3.5 pl-12 pr-4 text-base text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none"
          />
        </div>
      </div>

      {catalogError&&<p role="alert">目录加载失败，请稍后重试。</p>}
      {data&&data.count > 1 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex flex-wrap gap-2">
            {['', ...groups].map((g) => (
              <button
                key={g}
                aria-pressed={group === g}
                onClick={() => setGroup(g)}
                className="border border-[var(--color-border)] px-3 py-1.5 aria-pressed:bg-[var(--color-primary)] aria-pressed:text-[var(--color-primary-foreground)]"
              >
                {g || '全部分类'}
              </button>
            ))}
          </div>
          <select
            aria-label="软件排序"
            className="border border-[var(--color-border)] bg-[var(--color-card-background)] p-2"
            value={popular ? 'popular' : 'recent'}
            onChange={(e) => setPopular(e.target.value === 'popular')}
          >
            <option value="recent">最近更新</option>
            <option value="popular">近 7 天下载热度</option>
          </select>
        </div>
      )}
      {data&&(catalogPage>1||data.total>data.size)&&<nav aria-label="软件目录翻页" className="mb-4 flex gap-4 text-sm">
      <button disabled={catalogPage<=1} onClick={()=>setCatalogPage(catalogPage-1)}>上一页</button>
      <span>第 {catalogPage} 页 · 共 {data.total} 项</span>
      <button disabled={catalogPage*data.size>=data.total} onClick={()=>setCatalogPage(catalogPage+1)}>下一页</button></nav>}
      {!matches.length && group && (
        <button className="mb-6 text-sm underline" onClick={() => setGroup('')}>
          该分类暂无匹配，查看全部分类
        </button>
      )}
      {matches.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 font-display text-xl font-bold">
            {term ? '匹配的软件' : '软件与最新稳定版'}
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {matches.map((item) => (
              <article
                key={item.base}
                className="border border-[var(--color-border)] bg-[var(--color-card-background)] p-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <a
                    className="font-display text-lg font-bold hover:underline"
                    href={item.base + '/'}
                  >
                    {popular && item.rank > 0 && (
                      <span className="mr-2 font-data text-[var(--color-primary)]">
                        #{item.rank}
                      </span>
                    )}
                    {item.name}
                  </a>
                  <span className="font-data text-xs text-[var(--color-muted-foreground)]">
                    {item.date}
                  </span>
                </div>
                <div className="my-3 flex flex-wrap gap-2 text-xs">
                  {[...new Set([item.group, ...item.tags])].map(
                    (tag) =>
                      tag && (
                        <button
                          key={tag}
                          onClick={() => setQuery(tag)}
                          className="border border-[var(--color-border)] px-2 py-1 hover:border-[var(--color-primary)]"
                        >
                          {tag}
                        </button>
                      ),
                  )}
                </div>
                <div className="flex flex-wrap gap-4 text-sm text-[var(--color-primary)]">
                  {item.tag && (
                    <a
                      className="break-all hover:underline"
                      href={item.base + '/releases/' + encodeURIComponent(item.tag)}
                    >
                      {item.tag}
                    </a>
                  )}
                  <a href={item.base + '/guides'}>教程</a>
                  {item.action.href !== '/guides' && <a className="font-semibold break-all" href={item.base + item.action.href}>
                    {item.action.label} →
                  </a>}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {!term && guides.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-3 font-display text-xl font-bold">本站教程</h2>
          {guides.map((g) => (
            <Link
              key={g.slug}
              href={'/guides/' + g.slug}
              className="block border-t border-[var(--color-border)] py-3 hover:text-[var(--color-primary)]"
            >
              {g.title}
            </Link>
          ))}
        </section>
      )}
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
            本站内容 · {results.length} 条结果
          </p>
          {results.length === 0 && !matches.length ? (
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
                  href="/releases"
                  className="inline-flex items-center bg-[var(--color-primary)] px-4 py-2 text-xs font-semibold text-[var(--color-primary-foreground)] no-underline transition-opacity hover:opacity-90"
                >
                  查看更新日志 →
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

      {!loading && !searched && !matches.length && !guides.length && (
        <p className="py-8 text-center text-sm text-[var(--color-muted-foreground)]">
          输入关键词开始搜索。
        </p>
      )}
    </div>
  );
}
