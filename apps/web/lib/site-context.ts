import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { resolveSiteByHost } from './site-resolver';
import { resolvePreviewSite } from './preview';
import { buildDemoSite, shouldServeDemoSite } from './demo-site';
import { getPool } from './db';
import type { ResolvedSite } from '@cncopy/site-config';

/**
 * 页面级站点解析辅助(依据 V1_IMPLEMENTATION_PLAN.md §3.2 / §17.4)。
 *
 * - ALIAS:301 到 canonical PRIMARY。
 * - unknown / disabled / download / system:一律 404,绝不 fallback。
 * - preview:请求头携带 `x-cncopy-preview` 令牌(middleware 透传)且校验通过时,
 *   绕过 Host / status 直接按 siteId 解析,支持预览 DRAFT / DISABLED 站点。
 */

const PREVIEW_HEADER = 'x-cncopy-preview';

/**
 * 预览站点解析:HMAC 校验通过且站点存在时返回站点,否则 null。
 *
 * 未带令牌、签名不合法、已过期或站点不存在均返回 null。解析缓存最长 15 秒，其他连接提交后立即重查。
 */
const resolvePreviewOrNull = async (): Promise<ResolvedSite | null> => {
  const h = await headers();
  const token = h.get(PREVIEW_HEADER);
  if (!token) return null;
  return resolvePreviewSite(token);
};

/**
 * 是否为预览请求:仅当请求头携带的令牌**校验通过**且站点可解析时才为真。
 *
 * 不能只判断「请求头是否存在」——伪造 / 过期令牌不会切换站点(站点解析会回落
 * Host),但提示条仍会显示,误导管理员以为自己看到的是预览内容。这里复用与站点
 * 解析同一套校验(HMAC 签名 + 过期时间 + 站点存在),保证提示条与真实生效状态一致。
 */
export async function isPreviewRequest(): Promise<boolean> {
  return (await resolvePreviewOrNull()) != null;
}

export async function requirePrimarySite(): Promise<ResolvedSite> {
  const h = await headers();

  const preview = await resolvePreviewOrNull();
  if (preview) return preview;

  const resolution = await resolveSiteByHost(h.get('host'));

  if (resolution.kind === 'alias') {
    permanentRedirect(`https://${resolution.redirectTo}`);
  }
  if (resolution.kind === 'primary') {
    return resolution.site;
  }
  if (resolution.kind === 'unknown' && shouldServeDemoSite(getPool())) {
    return buildDemoSite(h.get('host'));
  }
  notFound();
}

/** generateMetadata 使用的非抛错解析:preview 或 primary 返回站点,其余返回 null。 */
export async function resolvePrimaryForMetadata(): Promise<ResolvedSite | null> {
  const h = await headers();

  const preview = await resolvePreviewOrNull();
  if (preview) return preview;

  const resolution = await resolveSiteByHost(h.get('host'));
  if (resolution.kind === 'primary') return resolution.site;
  if (resolution.kind === 'unknown' && shouldServeDemoSite(getPool())) {
    return buildDemoSite(h.get('host'));
  }
  return null;
}

/** 404 页使用的非抛错解析:返回当前站品牌,未知站返回 null。 */
export async function peekSiteBrand(): Promise<{
  brand: string;
  domain: string;
} | null> {
  const h = await headers();

  const preview = await resolvePreviewOrNull();
  if (preview) {
    return {
      brand: preview.brandName ?? preview.nameZh ?? preview.projectName ?? preview.domain,
      domain: preview.domain,
    };
  }

  const resolution = await resolveSiteByHost(h.get('host'));
  if (resolution.kind === 'primary' || resolution.kind === 'alias' || resolution.kind === 'download') {
    const site = resolution.site;
    return {
      brand: site.brandName ?? site.nameZh ?? site.projectName ?? site.domain,
      domain: site.domain,
    };
  }
  if (resolution.kind === 'unknown' && shouldServeDemoSite(getPool())) {
    const demo = buildDemoSite(h.get('host'));
    return {
      brand: demo.brandName ?? demo.nameZh ?? demo.domain,
      domain: demo.domain,
    };
  }
  return null;
}

/**
 * Route Handler 使用的非抛错解析:preview 或 primary 返回站点,其余(alias/unknown/
 * disabled/download/system)返回 null,由调用方映射到 404 响应。
 */
export async function resolvePrimarySiteForRoute(allowPreview = true): Promise<ResolvedSite | null> {
  const h = await headers();

  const preview = allowPreview ? await resolvePreviewOrNull() : null;
  if (preview) return preview;

  const resolution = await resolveSiteByHost(h.get('host'));
  if (resolution.kind === 'primary') return resolution.site;
  if (resolution.kind === 'unknown' && shouldServeDemoSite(getPool())) {
    return buildDemoSite(h.get('host'));
  }
  return null;
}
