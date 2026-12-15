import { convertSearch } from './search-analytics';
import { conversionAttribution } from './conversions';
import { createHash } from 'node:crypto';
import { downloadEvents } from '@cncopy/db';
import { createEventBuffer } from './event-buffer';
import { getConversionDb } from './conversion-db';
import { clientIp } from './client-ip';

interface PendingEvent {
  created_at: Date;
  site_id: number;
  asset_id: number | null;
  channel: string;
  ip_hash: string;
  referrer: string | null;
  conversion_visit_id?: number | null;
}

const buffer = createEventBuffer<PendingEvent>(
  'download',
  (batch, ids) => {
    getConversionDb()
      .insert(downloadEvents)
      .values(batch.map((event, i) => ({ ...event, event_id: ids[i] })))
      .onConflictDoNothing({ target: downloadEvents.event_id })
      .run();
  },
  { control: getConversionDb },
);
export const replayDownloadEvents = buffer.watchReplay;
export const eventBufferDepth = buffer.depth;

/** SHA256(ip),与 download-gateway 的 hashIP 约定一致(不落明文 IP)。 */
function hashIp(ip: string): string {
  return createHash('sha256').update(ip).digest('hex');
}

/** 仅保留 referrer 的 origin + pathname,剥离 query(避免记录含敏感参数的完整 URL)。
 * 保留 pathname 使 SEO 长尾文章(如 /guides/<slug>)带来的下载可归因到具体页面。 */
function requestReferrer(request: Request): string | null {
  const raw = request.headers.get('referer');
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`.slice(0, 512);
  } catch {
    return null;
  }
}

export function recordRedirectEvent(input: {
  siteId: number;
  assetId: number | null;
  channel: 'github' | 'pan';
  /** 网盘供应商(channel=pan 时),编码进 channel 便于统计细分具体网盘。 */
  provider?: string;
  /** SEO 归因来源(如教程 slug)；有值时写入 referrer 字段，便于按文章统计转化。 */
  ref?: string;
  request: Request;
}): void {
  convertSearch(input.request, input.siteId);
  // 显式 ref 优先于 HTTP Referer(前端 CTA 显式携带更可靠)。
  const referrer = input.ref ? `ref:${input.ref}` : requestReferrer(input.request);
  buffer.enqueue({
    created_at: new Date(),
    site_id: input.siteId,
    asset_id: input.assetId,
    channel: input.channel === 'pan' ? `pan:${input.provider ?? 'NONE'}` : input.channel,
    ip_hash: hashIp(clientIp(input.request)),
    referrer,
    conversion_visit_id: conversionAttribution(input.request, input.siteId, input.ref),
  });
}

export function recordRedeemEvent(input: {
  siteId: number;
  assetId: number;
  outcome: 'success' | 'fail';
  /** 失败原因(ErrorCode),便于后续分析兑换失败分布;仅 fail 时有效。 */
  errorCode?: string;
  request: Request;
}): void {
  if (input.outcome === 'success') convertSearch(input.request, input.siteId);
  buffer.enqueue({
    created_at: new Date(),
    site_id: input.siteId,
    asset_id: input.assetId,
    channel:
      input.outcome === 'success'
        ? 'redeem_success'
        : `redeem_fail:${input.errorCode ?? 'unknown'}`,
    ip_hash: hashIp(clientIp(input.request)),
    referrer: requestReferrer(input.request),
  });
}

export function recordFreeDirectEvent(input: {
  siteId: number;
  assetId: number;
  outcome: 'success' | 'fail';
  errorCode?: string;
  request: Request;
}): void {
  if (input.outcome === 'success') convertSearch(input.request, input.siteId);
  buffer.enqueue({
    created_at: new Date(),
    site_id: input.siteId,
    asset_id: input.assetId,
    channel:
      input.outcome === 'success'
        ? 'free_direct'
        : `free_direct_fail:${input.errorCode ?? 'unknown'}`,
    ip_hash: hashIp(clientIp(input.request)),
    referrer: requestReferrer(input.request),
  });
}
