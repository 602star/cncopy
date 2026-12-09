import { contentSlug, readSiteContentFile, serializeSiteContent } from '@cncopy/site-bundle';
import { adPlacements, eq, siteHosts, sites, projects, getSiteContentJson, ensureContentBaseline, saveContentDraft } from '@cncopy/db';
import { HostType, SiteStatus } from '@cncopy/shared';
import { z } from 'zod';
import { defineIdApi, err, ok } from '@/lib/api';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

const cloneSchema = z.object({
  domain: z.string().trim().min(3, '域名不能为空').max(253),
  slug: z.string().trim().max(64).optional(),
  name_zh: z.string().trim().max(128).optional(),
  project_id: z.number().int().positive().optional(),
});

/**
 * POST /api/sites/[id]/clone — 基于已有站点一键克隆主题、SEO 模板、Umami 配置与广告位结构，创建新的 DRAFT 站点。
 */
export const POST = defineIdApi({
  positive: true,
  body: cloneSchema,
  handler: async ({ db, ip }, sourceId, body) => {
    const [source] = await db.select().from(sites).where(eq(sites.id, sourceId)).limit(1);
    if (!source) return err('site_not_found', 404);

    const domain = body.domain.toLowerCase();
    const [dup] = await db.select({ id: sites.id }).from(sites).where(eq(sites.domain, domain)).limit(1);
    if (dup) return err('domain_exists', 409, { message: `域名 ${domain} 已存在` });

    const [dupHost] = await db
      .select({ id: siteHosts.id })
      .from(siteHosts)
      .where(eq(siteHosts.hostname, domain))
      .limit(1);
    if (dupHost) return err('host_exists', 409, { message: `主机名 ${domain} 已被占用` });

    const slug = (body.slug && body.slug.length > 0 ? body.slug : domain.replace(/[^a-z0-9-]/g, '-')).slice(0, 64);
    const projectId = body.project_id ?? source.project_id;

    const [created] = await db
      .insert(sites)
      .values({
        project_id: projectId,
        domain,
        slug,
        name_zh: body.name_zh || `${source.name_zh ?? source.domain}（克隆）`,
        brand_name: body.name_zh || source.brand_name,
        locale: source.locale,
        logo_url: source.logo_url,
        theme_json: source.theme_json,
        seo_json: source.seo_json,
        analytics_json: source.analytics_json,
        status: SiteStatus.DRAFT,
      })
      .returning();

    if (!created) return err('clone_failed', 500);

    await db.insert(siteHosts).values({
      site_id: created.id,
      hostname: domain,
      host_type: HostType.PRIMARY,
      is_canonical: true,
      enabled: true,
    });

    const project = db.select().from(projects).where(eq(projects.id, source.project_id)).get()!;
    const sourceJson = await getSiteContentJson(db, source.id) ?? serializeSiteContent(readSiteContentFile(contentSlug(source.slug, project.key)));
    const baseline = ensureContentBaseline(db, created.id, serializeSiteContent(readSiteContentFile(slug)));
    saveContentDraft(db, created.id, sourceJson, baseline.version, 'clone');

    // 复制广告位挂载结构（不复制历史广告事件）
    const placements = await db
      .select()
      .from(adPlacements)
      .where(eq(adPlacements.site_id, source.id));
    if (placements.length > 0) {
      await db.insert(adPlacements).values(
        placements.map((p) => ({
          site_id: created.id,
          slot_key: p.slot_key,
          campaign_id: p.campaign_id,
          page_rule: p.page_rule,
          device_rule: p.device_rule,
        })),
      );
    }

    await writeAudit({
      action: 'site.clone',
      entity_type: 'site',
      entity_id: created.id,
      after: { source_site_id: source.id, domain: created.domain, cloned_placements: placements.length },
      ip,
    });

    return ok({ site: created, clonedPlacements: placements.length }, 201);
  },
});
