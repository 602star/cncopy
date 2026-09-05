import { NextResponse } from 'next/server';
import { and, asc, createDb, desc, eq, inArray, like, or, releaseAssets, releases, searchReleasesByFts } from '@cncopy/db';
import { ReleaseStatus } from '@cncopy/shared';
import { getPool } from '@/lib/db';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { loadSiteContent } from '@/lib/site-content';
import { withHttpObserve } from '@/lib/observe';
import { observeSearchDuration } from '@cncopy/observability';

export const runtime = 'nodejs';

const MAX_RESULTS = 20;

interface SearchHit {
  type: 'release' | 'asset' | 'faq';
  title: string;
  snippet: string;
  href: string;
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
    const site = await resolvePrimarySiteForRoute();
    if (!site) {
      return NextResponse.json({ error: 'site_not_found' }, { status: 404 });
    }

    const url = new URL(request.url);
    const q = (url.searchParams.get('q') ?? '').trim();
    if (!q) {
      return NextResponse.json({ query: '', results: [] });
    }

    const db = createDb(getPool());
    const rawPool = getPool();
    const pattern = `%${q}%`;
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
      const byId = new Map<number, { id: number; tag: string; name: string | null; body: string | null; published_at: Date | null }>();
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
      releaseRows = ftsHits.map((h) => byId.get(h.id)).filter((r): r is NonNullable<typeof r> => !!r);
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
            or(like(releases.name, pattern), like(releases.tag, pattern), like(releases.body, pattern)),
          ),
        )
        .orderBy(desc(releases.published_at), desc(releases.id))
        .limit(MAX_RESULTS);
    }

    for (const r of releaseRows) {
      hits.push({
        type: 'release',
        title: r.name ?? r.tag,
        snippet: (r.body ?? '').slice(0, 120),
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
          eq(releaseAssets.project_id, site.projectId),
          eq(releases.draft, false),
          inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
          like(releaseAssets.name, pattern),
        ),
      )
      .orderBy(desc(releases.published_at), asc(releaseAssets.name))
      .limit(MAX_RESULTS);

    for (const a of assetRows) {
      hits.push({
        type: 'asset',
        title: a.name,
        snippet: `所属版本 ${a.tag}`,
        href: `/download?tag=${encodeURIComponent(a.tag)}`,
      });
    }

    // ── FAQ 命中(问 / 答) ──
    const content = await loadSiteContent({ id: site.id, slug: site.slug });
    const lower = q.toLowerCase();
    for (const item of content.faq) {
      if (
        item.q.toLowerCase().includes(lower) ||
        item.a.toLowerCase().includes(lower)
      ) {
        hits.push({
          type: 'faq',
          title: item.q,
          snippet: item.a.slice(0, 120),
          href: '/faq',
        });
      }
    }

    return NextResponse.json({ query: q, results: hits.slice(0, MAX_RESULTS * 3) });
  });
}
