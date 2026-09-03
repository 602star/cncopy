import { headers } from 'next/headers';
import { notFound, permanentRedirect } from 'next/navigation';
import { resolveSiteByHost } from './site-resolver';
import { resolvePreviewSite } from './preview';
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
 * 是否为预览请求:middleware 透传的 `x-cncopy-preview` 请求头存在即视为预览态。
 *
 * 仅做「是否存在」判断,不做密码学校验;供 SiteShell 渲染「预览模式」提示条
 * 与退出入口使用。真正的 HMAC 校验与站点解析仍由 resolvePreviewSite 完成。
 */
export async function isPreviewRequest(): Promise<boolean> {
  const h = await headers();
  return h.get(PREVIEW_HEADER) != null;
}

async function resolvePreviewOrNull(): Promise<ResolvedSite | null> {
  const h = await headers();
  const token = h.get(PREVIEW_HEADER);
  if (!token) return null;
  return resolvePreviewSite(token);
}

export async function requirePrimarySite(): Promise<ResolvedSite> {
  const h = await headers();

  const preview = await resolvePreviewOrNull();
  if (preview) return preview;

  const resolution = await resolveSiteByHost(h.get('host'));

  if (resolution.kind === 'alias') {
    permanentRedirect(`https://${resolution.redirectTo}`);
  }
  if (resolution.kind !== 'primary') {
    notFound();
  }
  return resolution.site;
}

/** generateMetadata 使用的非抛错解析:preview 或 primary 返回站点,其余返回 null。 */
export async function resolvePrimaryForMetadata(): Promise<ResolvedSite | null> {
  const h = await headers();

  const preview = await resolvePreviewOrNull();
  if (preview) return preview;

  const resolution = await resolveSiteByHost(h.get('host'));
  return resolution.kind === 'primary' ? resolution.site : null;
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
  return null;
}

/**
 * Route Handler 使用的非抛错解析:preview 或 primary 返回站点,其余(alias/unknown/
 * disabled/download/system)返回 null,由调用方映射到 404 响应。
 */
export async function resolvePrimarySiteForRoute(): Promise<ResolvedSite | null> {
  const h = await headers();

  const preview = await resolvePreviewOrNull();
  if (preview) return preview;

  const resolution = await resolveSiteByHost(h.get('host'));
  return resolution.kind === 'primary' ? resolution.site : null;
}
