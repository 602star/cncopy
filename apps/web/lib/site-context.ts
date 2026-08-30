import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { resolveSiteByHost } from './site-resolver';
import type { ResolvedSite } from '@cncopy/site-config';

/**
 * 页面级站点解析辅助(依据 V1_IMPLEMENTATION_PLAN.md §3.2 / §17.4)。
 *
 * - ALIAS:301 到 canonical PRIMARY。
 * - unknown / disabled / download / system:一律 404,绝不 fallback。
 */
export async function requirePrimarySite(): Promise<ResolvedSite> {
  const h = await headers();
  const resolution = await resolveSiteByHost(h.get('host'));

  if (resolution.kind === 'alias') {
    permanentRedirect(`https://${resolution.redirectTo}`);
  }
  if (resolution.kind !== 'primary') {
    notFound();
  }
  return resolution.site;
}

/** generateMetadata 使用的非抛错解析:仅 primary 返回站点,其余返回 null。 */
export async function resolvePrimaryForMetadata(): Promise<ResolvedSite | null> {
  const h = await headers();
  const resolution = await resolveSiteByHost(h.get('host'));
  return resolution.kind === 'primary' ? resolution.site : null;
}

/** 404 页使用的非抛错解析:返回当前站品牌,未知站返回 null。 */
export async function peekSiteBrand(): Promise<{
  brand: string;
  domain: string;
} | null> {
  const h = await headers();
  const resolution = await resolveSiteByHost(h.get('host'));
  if (resolution.kind === 'primary' || resolution.kind === 'alias' || resolution.kind === 'download') {
    const site = resolution.site;
    return {
      brand: site.brandName ?? site.nameZh ?? site.projectName ?? site.domain,
      domain: site.domain,
    };
  }
  return null;
}

/**
 * Route Handler 使用的非抛错解析:仅 primary 返回站点,其余(alias/unknown/
 * disabled/download/system)返回 null,由调用方映射到 404 响应。
 */
export async function resolvePrimarySiteForRoute(): Promise<ResolvedSite | null> {
  const h = await headers();
  const resolution = await resolveSiteByHost(h.get('host'));
  return resolution.kind === 'primary' ? resolution.site : null;
}
