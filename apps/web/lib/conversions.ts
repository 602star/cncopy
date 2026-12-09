import { findConversionVisit, markConversionClick } from '@cncopy/db';
import { previewSecretFromEnv } from '@cncopy/shared/preview';
import { conversionCookie, conversionSessionHash } from './conversion-session';
import { getConversionDb } from './conversion-db';

export const guideRef = (value: unknown): string | null =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,127}$/.test(value) ? value : null;
/** 归因失败不能影响下载。仅使用本站已记录、已点击的浏览会话，不按客户端提供的 ID 查其他站点。 */
export function conversionAttribution(
  request: Request,
  siteId: number,
  ref: unknown,
): number | null {
  try {
    if (request.headers.has('x-cncopy-preview')) return null;
    const slug = guideRef(ref);
    const hash = conversionSessionHash(previewSecretFromEnv(), conversionCookie(request), siteId);
    if (!slug || !hash) return null;
    const visit = findConversionVisit(getConversionDb(), siteId, hash, slug);
    return visit?.clicked_at ? visit.id : null;
  } catch {
    return null;
  }
}
export function recordGuideDownloadClick(request: Request, siteId: number, ref: unknown): void {
  try {
    if (request.headers.has('x-cncopy-preview')) return;
    const slug = guideRef(ref);
    const hash = conversionSessionHash(previewSecretFromEnv(), conversionCookie(request), siteId);
    if (slug && hash) markConversionClick(getConversionDb(), siteId, hash, slug);
  } catch {
    /* 统计失败仍跳转下载页 */
  }
}
