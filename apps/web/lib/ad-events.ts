import { adEvents, createDb } from '@cncopy/db';
import { createLogger } from '@cncopy/shared';
import { getPool } from './db';

const logger = createLogger('web');

/**
 * 广告事件（rendered / viewable / click）内存缓冲 + 定时批量 flush。
 *
 * 与 lib/events.ts 同款：把「每请求一次同步 INSERT」合并为「最多每 1s 一次批量
 * INSERT」，降低单机 SQLite 写锁热点、避免统计写入拖慢渲染/跳转。统计失败仅 log，
 * 绝不改变渲染/跳转结果，也不抛错。
 */

interface PendingAdEvent {
  site_id: number;
  campaign_id: number;
  placement_id: number | null;
  slot_key: string;
  event_type: 'rendered' | 'viewable' | 'click';
  ip_hash: string | null;
}

const buffer: PendingAdEvent[] = [];
const FLUSH_MS = 1000;
const MAX_BUFFER = 500;

let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;

async function flush(): Promise<void> {
  if (buffer.length === 0) return;
  if (flushing) return; // 已有 flush 在进行，下一轮定时器继续清空。
  flushing = true;
  const batch = buffer.splice(0, buffer.length);
  try {
    const db = createDb(getPool());
    await db.insert(adEvents).values(batch);
  } catch (err) {
    logger.warn('ad_event_flush_failed', {
      count: batch.length,
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    flushing = false;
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

export interface AdEventRecord {
  siteId: number;
  campaignId: number;
  placementId: number | null;
  slotKey: string;
  eventType: 'rendered' | 'viewable' | 'click';
  ipHash?: string | null;
}

/** best-effort 入队一条广告事件（同步，绝不抛错）。 */
export function recordAdEventBuffered(input: AdEventRecord): void {
  buffer.push({
    site_id: input.siteId,
    campaign_id: input.campaignId,
    placement_id: input.placementId,
    slot_key: input.slotKey,
    event_type: input.eventType,
    ip_hash: input.ipHash ?? null,
  });
  scheduleFlush();
}

/** 当前广告事件缓冲深度（供可观测性 gauge 上报）。 */
export function adEventBufferDepth(): number {
  return buffer.length;
}

// 进程退出前尽力 flush 一次，减少事件丢失（best-effort，不阻塞退出）。
if (typeof process !== 'undefined' && process.on) {
  process.on('beforeExit', () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    void flush();
  });
}
