import { z } from 'zod';
import {
  eq,
  and,
  inArray,
  sites,
  projects,
  siteRules,
  siteHosts,
  siteContents,
  releases,
  dailyReports,
} from '@cncopy/db';
import { contentSlug, readSiteContentFile, parseSiteContent } from '@cncopy/site-bundle';
import { dailySummary, yesterday } from '@cncopy/services';
import { defineApi, ok, err } from '@/lib/api';
import { siteCreateSchema } from '@/lib/validation';
import { writeAuditInTransaction } from '@/lib/audit';
import { diagnostics } from '@/lib/seo-diagnostics';
import { createHash } from 'node:crypto';

// 只缓存纯诊断结果。读取文件时保留实时校验，跨站标题冲突在使用缓存后单独处理。
const cache = new Map<number, { signature: string; issues: string[] }>();
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const list = db.select().from(sites).orderBy(sites.domain).all();
    const options = db
      .select({ id: projects.id, name: projects.name, key: projects.key })
      .from(projects)
      .all();
    const rules = new Map(
      db
        .select()
        .from(siteRules)
        .all()
        .map((r) => [r.site_id, r]),
    );
    const contentMap = new Map(
      db
        .select({ id: siteContents.site_id, value: siteContents.content_json })
        .from(siteContents)
        .all()
        .map((c) => [c.id, c.value]),
    );
    const tags = new Map<number, Set<string>>();
    for (const row of db
      .select({ project: releases.project_id, tag: releases.tag })
      .from(releases)
      .where(and(eq(releases.draft, false), inArray(releases.status, ['ACTIVE', 'PRERELEASE'])))
      .all()) {
      if (!tags.has(row.project)) tags.set(row.project, new Set());
      tags.get(row.project)!.add(row.tag);
    }
    const titles = new Map<string, number>();
    function title(row: typeof sites.$inferSelect) {
      return String(row.seo_json.title ?? '')
        .trim()
        .toLowerCase();
    }
    for (const row of list) titles.set(title(row), (titles.get(title(row)) ?? 0) + 1);
    const current = new Set(list.map((row) => row.id));
    for (const id of cache.keys()) if (!current.has(id)) cache.delete(id);
    const rows = await Promise.all(
      list.map(async (row) => {
        let issues: string[];
        try {
          const json = contentMap.get(row.id);
          const versions = tags.get(row.project_id) ?? new Set<string>();
          const signature =
            json &&
            createHash('sha256')
              .update(json)
              .update(JSON.stringify([row.domain, row.seo_json, [...versions]]))
              .digest('hex');
          const cached = cache.get(row.id);
          if (signature && cached?.signature === signature) {
            issues = [...cached.issues];
          } else {
            const content = json
              ? parseSiteContent(JSON.parse(json))
              : readSiteContentFile(
                  contentSlug(row.slug, options.find((o) => o.id === row.project_id)!.key),
                );
            issues = diagnostics(row.domain, row.seo_json, content, versions);
            if (signature) cache.set(row.id, { signature, issues: [...issues] });
          }
        } catch {
          issues = ['无法读取已发布内容'];
        }
        if (title(row) && titles.get(title(row))! > 1)
          issues.unshift('首页 SEO 标题与其他站点重复');
        return {
          id: row.id,
          domain: row.domain,
          name: row.brand_name || row.name_zh || row.domain,
          status: row.status,
          issues,
          rules: rules.get(row.id) ?? { ads: true, github: true, pan: true, direct: true },
        };
      }),
    );
    const params = new URL(request.url).searchParams;
    const q = params.get('q')?.trim().toLowerCase() ?? '';
    const matches = rows.filter(
      (r) =>
        (!params.has('issues') || r.issues.length) &&
        (r.domain + ' ' + r.name).toLowerCase().includes(q),
    );
    const page = Math.max(1, Math.floor(Number(params.get('page')) || 1));
    const day = yesterday();
    const report = db.select().from(dailyReports).where(eq(dailyReports.day, day)).get();
    return ok(
      {
        sites: matches.slice((page - 1) * 50, page * 50),
        total: matches.length,
        projects: options,
        day,
        summary: report?.payload ?? dailySummary(db, day),
        state: report?.state,
      },
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  },
});
const id = z.number().int().positive();
const create = z.object({
  project_id: id,
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
  name_zh: z.string().trim().min(1).max(128),
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
    .optional(),
});
const changes = z
  .object({
    announcement: siteCreateSchema.shape.announcement,
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().min(1).max(500).optional(),
    ads: z.boolean().optional(),
    direct: z.boolean().optional(),
    github: z.boolean().optional(),
    pan: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0);
const conflict = (message: string) => err('conflict', 409, { message });
export const POST = defineApi({
  body: z.union([
    z.object({ create: z.array(create).min(1).max(100) }).strict(),
    z.object({ ids: z.array(id).min(1).max(100), changes }).strict(),
  ]),
  handler: ({ db, ip }, body) =>
    db.transaction(
      (tx) => {
        if ('create' in body) {
          const domains = new Set(
            tx
              .select({ hostname: siteHosts.hostname })
              .from(siteHosts)
              .all()
              .map((h) => h.hostname.toLowerCase()),
          );
          const slugs = new Set<string>();
          for (const row of tx.select().from(sites).all()) {
            for (const value of [row.domain, row.www_domain, row.download_domain])
              if (value) domains.add(value.toLowerCase());
            if (row.slug) slugs.add(row.slug);
          }
          const projectIds = new Set(
            tx
              .select({ id: projects.id })
              .from(projects)
              .all()
              .map((p) => p.id),
          );
          const rows = body.create.map((row) => ({
            ...row,
            slug: row.slug ?? row.domain.replace(/\./g, '-').slice(0, 64),
          }));
          for (const row of rows) {
            if (!projectIds.has(row.project_id)) return conflict('项目不存在 ' + row.project_id);
            if (domains.has(row.domain) || slugs.has(row.slug))
              return conflict('域名或内容目录重复 ' + row.domain + ' / ' + row.slug);
            domains.add(row.domain);
            slugs.add(row.slug);
          }
          for (const row of rows) {
            const site = tx
              .insert(sites)
              .values({ ...row, status: 'DRAFT' })
              .returning()
              .get();
            tx.insert(siteHosts)
              .values({
                site_id: site.id,
                hostname: row.domain,
                is_canonical: true,
                host_type: 'PRIMARY',
              })
              .run();
            writeAuditInTransaction(tx, {
              ip,
              action: 'site.batch_create',
              entity_type: 'site',
              entity_id: site.id,
              after: row,
            });
          }
          return ok({ count: rows.length });
        }
        const rows = tx.select().from(sites).where(inArray(sites.id, body.ids)).all();
        if (rows.length !== body.ids.length) return conflict('选中站点已变化，请刷新');
        const { announcement, title, description, ...flags } = body.changes;
        const plans = rows.map((row) => {
          const current = tx
            .select()
            .from(siteRules)
            .where(eq(siteRules.site_id, row.id))
            .get() ?? { site_id: row.id, ads: true, direct: true, github: true, pan: true };
          const next = { ...current, ...flags };
          const format = (text: string) =>
            text.replace(/\{(name|domain)\}/g, (_, key) =>
              key === 'domain' ? row.domain : row.brand_name || row.name_zh || row.domain,
            );
          const seo = {
            ...row.seo_json,
            ...(title ? { title: format(title) } : {}),
            ...(description ? { description: format(description) } : {}),
          };
          return { row, current, next, seo };
        });
        for (const { row, next, seo } of plans) {
          if (!next.direct && !next.github && !next.pan)
            return conflict(row.domain + ' 必须保留至少一个下载渠道');
          if (
            (title && String(seo.title).length > 160) ||
            (description && String(seo.description).length > 500)
          )
            return conflict(row.domain + ' 替换后的 SEO 内容过长');
        }
        for (const { row, current, next, seo } of plans) {
          const patch = { announcement, seo_json: seo, updated_at: new Date() };
          tx.update(sites).set(patch).where(eq(sites.id, row.id)).run();
          if (Object.keys(flags).length)
            tx.insert(siteRules)
              .values(next)
              .onConflictDoUpdate({ target: siteRules.site_id, set: next })
              .run();
          writeAuditInTransaction(tx, {
            ip,
            action: 'site.batch_update',
            entity_type: 'site',
            entity_id: row.id,
            before: { announcement: row.announcement, seo_json: row.seo_json, rules: current },
            after: { ...patch, rules: next },
          });
        }
        return ok({ count: rows.length });
      },
      { behavior: 'immediate' },
    ),
});
