import { and, desc, eq, isNotNull, projects, releases, SETTINGS_KEYS, sites, systemLogs, writeSystemLog } from '@cncopy/db';
import { ReleaseStatus, SiteStatus } from '@cncopy/shared';
import { z } from 'zod';
import { defineApi, err, ok } from '@/lib/api';
import { getSetting } from '@/lib/settings';

import { projectColumns } from '@/lib/project-columns';

export const runtime = 'nodejs';

async function resolveIndexNowKey(): Promise<string> {
  const fromDb = (await getSetting(SETTINGS_KEYS.SEO_INDEXNOW_KEY)).trim();
  if (fromDb) return fromDb;
  return (process.env.INDEXNOW_KEY ?? '').trim();
}

const postSchema = z.object({
  siteId: z.number().int().positive().optional(),
});

/**
 * GET /api/seo-submit — 返回 IndexNow 配置状态、活跃站点列表及最近 30 条 SEO 推送日志。
 */
export const GET = defineApi({
  handler: async ({ db }) => {
    const indexNowKey = await resolveIndexNowKey();
    const activeSites = await db
      .select({
        project: projectColumns,
        id: sites.id,
        domain: sites.domain,
        name_zh: sites.name_zh,
        project_id: sites.project_id,
        status: sites.status,
      })
      .from(sites)
      .innerJoin(projects, eq(sites.project_id, projects.id))
      .where(eq(sites.status, SiteStatus.ACTIVE));

    const recentLogs = await db
      .select({
        id: systemLogs.id,
        level: systemLogs.level,
        message: systemLogs.message,
        context: systemLogs.context,
        created_at: systemLogs.created_at,
      })
      .from(systemLogs)
      .where(eq(systemLogs.service, 'seo-submit'))
      .orderBy(desc(systemLogs.created_at), desc(systemLogs.id))
      .limit(30);

    return ok({
      indexNowConfigured: Boolean(indexNowKey),
      indexNowKey: indexNowKey || null,
      sites: activeSites,
      logs: recentLogs.map((l) => ({
        id: l.id,
        level: l.level,
        message: l.message,
        context: l.context ?? null,
        created_at: l.created_at?.toISOString() ?? null,
      })),
    });
  },
});

export const POST = defineApi({
  body: postSchema,
  handler: async ({ db }, body) => {
    const indexNowKey = await resolveIndexNowKey();
    if (!indexNowKey) {
      return err('indexnow_not_configured', 400, { message: '未配置 IndexNow Key，请先在设置或本页一键生成后推送' });
    }

    const conds = [eq(sites.status, SiteStatus.ACTIVE)];
    if (body.siteId) conds.push(eq(sites.id, body.siteId));

    const targetSites = await db
      .select({ id: sites.id, domain: sites.domain, project_id: sites.project_id })
      .from(sites)
      .where(and(...conds));

    if (targetSites.length === 0) {
      return err('no_active_sites', 404, { message: '未找到可推送的活跃站点' });
    }

    const results: Array<{ siteId: number; domain: string; urls: number; ok: boolean; status: number | null; error?: string }> = [];

    for (const s of targetSites) {
      const relRows = await db
        .select({ tag: releases.tag })
        .from(releases)
        .where(
          and(
            eq(releases.project_id, s.project_id),
            eq(releases.draft, false),
            eq(releases.status, ReleaseStatus.ACTIVE),
            isNotNull(releases.published_at),
          ),
        )
        .orderBy(desc(releases.published_at))
        .limit(10);

      const urlList = [
        `https://${s.domain}/`,
        `https://${s.domain}/download`,
        `https://${s.domain}/releases`,
        ...relRows.map((r) => `https://${s.domain}/releases/${encodeURIComponent(r.tag)}`),
      ];

      try {
        const res = await fetch('https://api.indexnow.org/indexnow', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({
            host: s.domain,
            key: indexNowKey,
            urlList,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        const okStatus = res.ok || res.status === 202 || res.status === 429;
        results.push({
          siteId: s.id,
          domain: s.domain,
          urls: urlList.length,
          ok: okStatus,
          status: res.status,
          error: okStatus ? undefined : `IndexNow HTTP ${res.status}`,
        });
      } catch (e) {
        results.push({
          siteId: s.id,
          domain: s.domain,
          urls: urlList.length,
          ok: false,
          status: null,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    const errored = results.filter((r) => !r.ok).length;
    const submitted = results.filter((r) => r.ok).reduce((sum, r) => sum + r.urls, 0);

    await writeSystemLog(db, {
      service: 'seo-submit',
      level: errored > 0 ? 'warn' : 'info',
      message: `manual seo submit: sites=${results.length}, urls=${submitted}, errored=${errored}`,
      context: { results },
    });

    return ok({ sites: results.length, submitted, errored, results });
  },
});
