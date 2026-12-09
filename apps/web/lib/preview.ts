import { previewSecretFromEnv, previewClaimsFromToken } from '@cncopy/shared/preview';
import { contentRevision, createDb } from '@cncopy/db';
import { getPool } from './db';
import type { ResolvedSite } from '@cncopy/site-config';
import { resolveSiteById } from './site-resolver';

/**
 * 站点预览解析(web 端)。
 *
 * 验证预览令牌后,按 siteId 解析站点(绕过 Host / status 校验,支持 DRAFT /
 * DISABLED 预览)。无效令牌或站点不存在返回 null。
 */

export async function resolvePreviewSite(
  token: string | null | undefined,
): Promise<ResolvedSite | null> {
  if (!token) return null;
  const claims = previewClaimsFromToken(previewSecretFromEnv(), token);
  if (!claims) return null;
  if (claims.revisionId && !contentRevision(createDb(getPool()), claims.siteId, claims.revisionId)) return null;
  const resolved = await resolveSiteById(claims.siteId);
  return resolved ? { ...resolved.site, seo: { ...resolved.site.seo, noindex: true } } : null;
}
