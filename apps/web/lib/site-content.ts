import { headers } from 'next/headers';
import { previewClaimsFromToken, previewSecretFromEnv } from '@cncopy/shared/preview';
import { cache } from 'react';
import { createDb, getSiteContentJson, contentRevision } from '@cncopy/db';
import { readSiteContentFile, parseSiteContent, type SiteContent } from '@cncopy/site-bundle';
import { DEMO_SITE_CONTENT, isDemoSite } from './demo-site';
import { getPool } from './db';

/**
 * 站点中文内容(依据 V1_IMPLEMENTATION_PLAN.md §19.2)。
 *
 * V2「内容入 DB」:内容优先从 `site_contents` 表读取,缺失/损坏/迁移未应用时
 * 回退到文件系统 `content/sites/<slug>/site-content.json`,保证平滑过渡与回滚。
 */

export type {
  Article,
  ContactContent,
  DownloadContent,
  FaqItem,
  FeatureItem,
  HomeContent,
  InstallContent,
  InstallStep,
  ReleaseSummary,
  SiteContent,
  StandardPageContent,
} from '@cncopy/site-bundle';
export { emptyContent } from '@cncopy/site-bundle';

const loadSiteContentCached = cache(async (siteId: number, slug: string): Promise<SiteContent> => {
  try {
    const db = createDb(getPool());
    const json = await getSiteContentJson(db, siteId);
    if (json !== null) {
      return parseSiteContent(JSON.parse(json));
    }
  } catch {
    // DB 读取失败（表未迁移 / 连接异常）时回退文件系统，保证站点仍可渲染。
  }
  return readSiteContentFile(slug);
});

/** 读取某站点内容（同请求内按 (id, slug) React.cache 去重）;DB 优先、文件系统回退。 */
export async function loadSiteContent(site: {
  id: number;
  slug: string;
}, publishedOnly = false): Promise<SiteContent> {
  if (isDemoSite(site)) return DEMO_SITE_CONTENT;
  if (!publishedOnly) {
    const token = (await headers()).get('x-cncopy-preview');
    const claims = token ? previewClaimsFromToken(previewSecretFromEnv(), token) : null;
    if (claims?.siteId === site.id && claims.revisionId) {
      const revision = contentRevision(createDb(getPool()), site.id, claims.revisionId);
      if (revision) return parseSiteContent(JSON.parse(revision.content_json));
    }
  }
  return loadSiteContentCached(site.id, site.slug);
}
