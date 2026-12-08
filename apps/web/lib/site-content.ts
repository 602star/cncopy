import { cache } from 'react';
import { createDb, getSiteContentJson } from '@cncopy/db';
import { readSiteContentFile, parseSiteContent, type SiteContent } from '@cncopy/site-bundle';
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
}): Promise<SiteContent> {
  return loadSiteContentCached(site.id, site.slug);
}
