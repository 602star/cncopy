import { createHash } from 'node:crypto';
import {directoryPage} from '@/lib/directory';
import { trackSearch } from '@/lib/search-analytics';
import { NextResponse } from 'next/server';
import {
  sql,
  and,
  asc,
  createDb,
  contentState,
  desc,
  eq,
  inArray,
  like,
  or,
  releaseAssets,
  releases,
  searchReleasesByFts,
} from '@cncopy/db';
import { fileChannel } from '@/lib/releases';
import { downloadRules } from '@/lib/site-rules';
import { isDownloadableAsset, ReleaseStatus } from '@cncopy/shared';
import { getPool } from '@/lib/db';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { loadSiteContent } from '@/lib/site-content';
import { clientIp } from '@/lib/client-ip';
import { checkRateLimit } from '@/lib/rate-limit';
import { getSearchCache, setSearchCache } from '@/lib/search-cache';
import { withHttpObserve } from '@/lib/observe';
import {
  observeSearchDuration,
  observeSearchCache,
  recordRateLimited,
} from '@cncopy/observability';

export const runtime = 'nodejs';

const NOINDEX = { 'X-Robots-Tag': 'noindex, nofollow, noarchive' };

const MAX_RESULTS = 20;
const MAX_QUERY_LEN = 128;

// 搜索是公开读接口，阈值比 redeem 宽松（60 次/分钟/IP/站点），既拦高频滥用又不误伤正常连续搜索。
const SEARCH_LIMIT_PER_IP = 60;
const SEARCH_WINDOW_MS = 60_000;

function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (c) => `\\${c}`);
}

interface SearchHit {
  type: 'release' | 'asset' | 'guide' | 'faq';
  title: string;
  snippet: string;
  href: string;
}

interface SearchResponse {
  query: string;
  results: SearchHit[];
}

/**
 * 站内搜索(依据 G4)。
 *
 * 严格按当前站点 project_id 隔离,绝不跨租户返回数据。
 * 覆盖:Release(名称/tag/正文)、资产(文件名)、FAQ(问/答)。
 *
 * Release 正文检索优先走 FTS5(trigram,支持中文子串);短查询(<3 字符)
 * 或 FTS 异常时回退 `LIKE '%q%'`,保证行为与旧实现一致。
 */
export async function GET(request: Request): Promise<NextResponse> {
  return withHttpObserve('/api/search', 'GET', async () => {
    const site = await resolvePrimarySiteForRoute(false);
    if (!site) {
      return NextResponse.json({ error: 'site_not_found' }, { status: 404 });
    }

    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, MAX_QUERY_LEN);
    if (!q) {
      return NextResponse.json({ query: '', results: [] }, { headers: NOINDEX });
    }

    // 公开未鉴权 + 每请求查库（FTS5/LIKE），按 IP+站点限流，阻止高频滥用放大 DB 压力。
    const ip = clientIp(request);
    const rl = checkRateLimit(`search:${site.id}:${ip}`, SEARCH_LIMIT_PER_IP, SEARCH_WINDOW_MS);
    if (!rl.allowed) {
      recordRateLimited('web', 'search');
      return NextResponse.json(
        { error: 'rate_limited', query: q, results: [] },
        {
          status: 429,
          headers: { ...NOINDEX, 'Retry-After': String(Math.ceil(rl.retryAfterMs / 1000)) },
        },
      );
    }

    // 结果缓存（60s TTL）：连续/热门查询直接命中，跳过 FTS/LIKE/内容文件读取。
    const db = createDb(getPool());
    const rules = downloadRules(site.id);
    const version = db
      .select({
        key: sql<
          string | null
        >`group_concat(${releases.id} || ':' || ${releases.status} || ':' || ${releases.updated_at} || ':' || ${releases.draft})`,
      })
      .from(releases)
      .where(eq(releases.project_id, site.projectId))
      .get()?.key;
    const visibility = createHash('sha256')
      .update(version ?? '')
      .digest('hex');
    const revision = getPool().pragma('data_version', {simple: true});
    const cacheKey = `${site.id}:${revision}:${visibility}:${contentState(db, site.id)?.published_revision_id ?? 0}:${q.toLowerCase()}`;
    const respond = (data: SearchResponse) => {
      const res = NextResponse.json(data, { headers: NOINDEX });
      trackSearch(request,res,site.id,q,data.results.length>0||(request.headers.has('x-directory-match')&&directoryPage(createDb(getPool()),site.domain,{q}).total>0));
      return res;
    };
    const cached = getSearchCache<SearchResponse>(cacheKey);
    if (cached) {
      observeSearchCache('web', 'hit');
      return respond(cached);
    }
    observeSearchCache('web', 'miss');

    const rawPool = getPool();
    const pattern = `%${escapeLike(q)}%`;
    const hits: SearchHit[] = [];

    // ── Release 命中(名称 / tag / 正文) ──
    const ftsStart = performance.now();
    const ftsHits = searchReleasesByFts(rawPool, site.projectId, q, MAX_RESULTS);
    const usedFts = ftsHits && ftsHits.length > 0;
    observeSearchDuration('web', usedFts ? 'fts' : 'like', performance.now() - ftsStart);

    let releaseRows: {
      id: number;
      tag: string;
      name: string | null;
      body: string | null;
      published_at: Date | null;
    }[];

    if (usedFts) {
      // FTS 命中:按 FTS 相关度顺序回读详情行(保持租户 + 状态过滤)。
      const ids = ftsHits.map((h) => h.id);
      const byId = new Map<
        number,
        {
          id: number;
          tag: string;
          name: string | null;
          body: string | null;
          published_at: Date | null;
        }
      >();
      const rows = await db
        .select({
          id: releases.id,
          tag: releases.tag,
          name: releases.name,
          body: releases.body,
          published_at: releases.published_at,
        })
        .from(releases)
        .where(
          and(
            eq(releases.project_id, site.projectId),
            eq(releases.draft, false),
            inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
            inArray(releases.id, ids),
          ),
        );
      for (const r of rows) byId.set(r.id, r);
      releaseRows = ftsHits
        .map((h) => byId.get(h.id))
        .filter((r): r is NonNullable<typeof r> => !!r);
    } else {
      // LIKE 回退(短查询 / FTS 未命中)。
      releaseRows = await db
        .select({
          id: releases.id,
          tag: releases.tag,
          name: releases.name,
          body: releases.body,
          published_at: releases.published_at,
        })
        .from(releases)
        .where(
          and(
            eq(releases.project_id, site.projectId),
            eq(releases.draft, false),
            inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
            or(
              like(releases.name, pattern),
              like(releases.tag, pattern),
              like(releases.body, pattern),
            ),
          ),
        )
        .orderBy(desc(releases.published_at), desc(releases.id))
        .limit(MAX_RESULTS);
    }

    for (const r of releaseRows) {
      hits.push({
        type: 'release',
        title: r.name ?? r.tag,
        snippet: (r.body ?? '').slice(0, 480).replace(/^\s*(?:#{1,6}|[-*+>])\s+/gm, '').replace(/[*_`]{1,3}/g, '').replace(/\s+/g, ' ').trim().slice(0, 120),
        href: `/releases/${encodeURIComponent(r.tag)}`,
      });
    }

    // ── 资产命中(文件名) ──
    const assetRows = await db
      .select({
        id: releaseAssets.id,
        name: releaseAssets.name,
        size: releaseAssets.size,
        tag: releases.tag,
      })
      .from(releaseAssets)
      .innerJoin(releases, eq(releaseAssets.release_id, releases.id))
      .where(
        and(
          eq(releaseAssets.withdrawn, false), eq(releaseAssets.project_id, site.projectId),
          eq(releases.draft, false),
          inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
          sql`${releases.issue_note} is null and ${releaseAssets.size}>0`,
          fileChannel({ direct: rules.direct, github: rules.github && site.githubVisibility !== 'DISABLED' }),
          like(releaseAssets.name, pattern),
        ),
      )
      .orderBy(desc(releases.published_at), asc(releaseAssets.name))
      .limit(MAX_RESULTS);

    for (const a of assetRows) {
      if (!isDownloadableAsset(a.name)) continue;
      hits.push({
        type: 'asset',
        title: a.name,
        snippet: `所属版本 ${a.tag}`,
        href: `/download?tag=${encodeURIComponent(a.tag)}&platform=all&arch=all#file-${a.id}`,
      });
    }

    // ── 长尾教程命中(标题 / 摘要 / 正文) ──
    const content = await loadSiteContent({ id: site.id, slug: site.slug }, true);
    const lower = q.toLowerCase();
    for (const article of content.articles) {
      if (
        article.title.toLowerCase().includes(lower) ||
        article.description.toLowerCase().includes(lower) ||
        article.body.toLowerCase().includes(lower)
      ) {
        hits.push({
          type: 'guide',
          title: article.title,
          snippet: (article.description || article.body).slice(0, 120),
          href: `/guides/${encodeURIComponent(article.slug)}`,
        });
      }
    }

    // ── FAQ 命中(问 / 答) ──
    for (const item of content.faq) {
      if (item.q.toLowerCase().includes(lower) || item.a.toLowerCase().includes(lower)) {
        hits.push({
          type: 'faq',
          title: item.q,
          snippet: item.a.slice(0, 120),
          href: '/faq',
        });
      }
    }

    const response: SearchResponse = { query: q, results: hits.slice(0, MAX_RESULTS * 3) };
    setSearchCache(cacheKey, response);
    return respond(response);
  });
}
