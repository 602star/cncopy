import { eq } from '@cncopy/db';
import { createDb, projects, siteHosts, sites, siteContents, contentRevision, type Db } from '@cncopy/db';
import { contentSlug, readSiteContentFile } from './io';
import { parseSiteContent } from './content';
import {
  BUNDLE_KIND,
  SITE_BUNDLE_SCHEMA_VERSION,
  type BundleGenerator,
  type SiteBundle,
} from './schema';

/**
 * 导出站点定义包:project + site + hosts + theme/seo/analytics + content。
 * 仅读控制库与内容文件,不做任何写操作,跨站边界以 site_id/project_id 为准。
 */

export interface ExportSiteOptions {
  siteId?: number;
  domain?: string;
  draft?: boolean;
}

export class SiteBundleExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SiteBundleExportError';
  }
}

export async function exportSiteBundle(
  db: Db,
  opts: ExportSiteOptions,
  generator: BundleGenerator = 'cli',
): Promise<SiteBundle> {
  if (opts.siteId === undefined && !opts.domain) {
    throw new SiteBundleExportError('export: 需要提供 siteId 或 domain');
  }

  const site =
    opts.siteId !== undefined
      ? (await db.select().from(sites).where(eq(sites.id, opts.siteId)).limit(1))[0]
      : (await db.select().from(sites).where(eq(sites.domain, opts.domain as string)).limit(1))[0];

  if (!site) throw new SiteBundleExportError(`export: 站点不存在 (${opts.domain ?? opts.siteId})`);

  const project = (
    await db.select().from(projects).where(eq(projects.id, site.project_id)).limit(1)
  )[0];
  if (!project) throw new SiteBundleExportError(`export: 项目不存在 (id=${site.project_id})`);

  const hosts = await db.select().from(siteHosts).where(eq(siteHosts.site_id, site.id)).orderBy(siteHosts.id);

  const slug = contentSlug(site.slug, project.key);
  const state = db.select().from(siteContents).where(eq(siteContents.site_id, site.id)).get();
  const draft = opts.draft && state?.draft_revision_id ? contentRevision(db, site.id, state.draft_revision_id) : null;
  const json = draft?.content_json ?? state?.content_json;
  const content = json ? parseSiteContent(JSON.parse(json)) : readSiteContentFile(slug);

  const bundle: SiteBundle = {
    schema_version: SITE_BUNDLE_SCHEMA_VERSION,
    kind: BUNDLE_KIND,
    meta: {
      exported_at: new Date().toISOString(),
      source_domain: site.domain,
      source_site_id: site.id,
      generator,
    },
    project: {
      key: project.key,
      name: project.name,
      github_owner: project.github_owner ?? null,
      github_repo: project.github_repo ?? null,
      official_url: project.official_url ?? null,
      license_name: project.license_name ?? null,
      authorization_expires_at: project.authorization_expires_at
        ? project.authorization_expires_at.toISOString()
        : null,
      authorization_note: project.authorization_note ?? null,
      github_visibility: project.github_visibility,
      source_auth_mode: project.source_auth_mode,
    },
    site: {
      domain: site.domain,
      www_domain: site.www_domain ?? null,
      download_domain: site.download_domain ?? null,
      slug: site.slug ?? null,
      name_zh: site.name_zh ?? null,
      brand_name: site.brand_name ?? null,
      locale: site.locale,
      logo_url: site.logo_url ?? null,
      theme: site.theme_json ?? {},
      seo: site.seo_json ?? {},
      analytics: site.analytics_json ?? {},
      status: site.status,
    },
    hosts: hosts.map((h) => ({
      hostname: h.hostname,
      host_type: h.host_type,
      is_canonical: h.is_canonical,
      enabled: h.enabled,
    })),
    content,
  };

  return bundle;
}

/** 确定性序列化:固定键序(按对象定义顺序)、2 空格缩进、UTF-8、末尾换行。 */
export function serializeSiteBundle(bundle: SiteBundle): string {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

/** 便捷函数:按 siteId 或 domain 导出一个完整 bundle。 */
export async function exportSiteBundleBy(
  db: Db,
  ref: { siteId?: number; domain?: string },
  generator: BundleGenerator = 'cli',
): Promise<SiteBundle> {
  return exportSiteBundle(db, ref, generator);
}

// 供 CLI/测试使用的最小 Db 工厂(与 @cncopy/db 的 createDb 一致)。
export { createDb };
