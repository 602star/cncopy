import { conversionAttribution } from './conversions';
import { createHash } from 'node:crypto';
import { createDb, downloadEvents } from '@cncopy/db';
import { createLogger } from '@cncopy/shared';
import { recordEventFlush, recordEventsFlushed, recordEventsDropped } from '@cncopy/observability';
import { getPool } from './db';
import { clientIp } from './client-ip';

const logger = createLogger('web');

/**
 * best-effort 记录一次渠道跳转/兑换事件(依据 V1_IMPLEMENTATION_PLAN.md §20.2 / §24.2)。
 *
 * 为降低单机 SQLite 的写锁热点、并避免统计写入拖慢跳转响应,这里采用
 * 内存缓冲 + 定时批量 flush:调用方立即返回,事件在后台合并为一次
 * 多行 INSERT。统计失败仅 log,绝不改变跳转/兑换结果,也不应抛错。
 */

interface PendingEvent {
  site_id: number;
  asset_id: number | null;
  channel: string;
  ip_hash: string;
  referrer: string | null;
  conversion_visit_id?: number | null;
}

const buffer: PendingEvent[] = [];
const FLUSH_MS = 1000;
const MAX_BUFFER = 500;

let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;

async function flush(): Promise<void> {
  if (buffer.length === 0) return;
  if (flushing) return; // 已有 flush 在进行,下一轮定时器会继续清空。
  flushing = true;
  const batch = buffer.splice(0, buffer.length);
  try {
    const db = createDb(getPool());
    await db.insert(downloadEvents).values(batch);
    recordEventFlush('web', 'success');
    recordEventsFlushed('web', batch.length);
  } catch (err) {
    recordEventFlush('web', 'failed');
    recordEventsDropped('web', batch.length);
    logger.warn('event_flush_failed', {
      count: batch.length,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    flushing = false;
    // flush 期间若又有新事件积压,补调度下一次 flush,避免长期滞留。
    if (buffer.length > 0 && !flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void flush();
      }, FLUSH_MS);
    }
  }
}

function scheduleFlush(): void {
  if (flushTimer) return;
  if (buffer.length >= MAX_BUFFER) {
    void flush();
    return;
  }
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush();
  }, FLUSH_MS);
}

function enqueue(event: PendingEvent): void {
  buffer.push(event);
  scheduleFlush();
}

/** 当前事件缓冲深度（供可观测性 gauge 上报）。 */
export function eventBufferDepth(): number {
  return buffer.length;
}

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
  // 显式 ref 优先于 HTTP Referer(前端 CTA 显式携带更可靠)。
  const referrer = input.ref ? `ref:${input.ref}` : requestReferrer(input.request);
  enqueue({
    site_id: input.siteId,
    asset_id: input.assetId,
    channel:
      input.channel === 'pan' ? `pan:${input.provider ?? 'NONE'}` : input.channel,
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
  enqueue({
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
  enqueue({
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

// 进程退出前尽力 flush 一次,减少事件丢失(仍属 best-effort,不阻塞退出)。
if (typeof process !== 'undefined' && process.on) {
  process.on('beforeExit', () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    // better-sqlite3 为同步驱动,flush 的写入会立即执行。
    void flush();
  });
}
