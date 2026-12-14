import { adEvents } from '@cncopy/db';
import { createEventBuffer } from './event-buffer';
import { getConversionDb } from './conversion-db';

interface PendingAdEvent {
  created_at: Date;
  site_id: number;
  campaign_id: number;
  placement_id: number | null;
  slot_key: string;
  event_type: 'rendered' | 'viewable' | 'click';
  ip_hash: string | null;
}

const buffer = createEventBuffer<PendingAdEvent>(
  'ad',
  (batch, ids) => {
    getConversionDb()
      .insert(adEvents)
      .values(batch.map((event, i) => ({ ...event, event_id: ids[i] })))
      .onConflictDoNothing({ target: adEvents.event_id })
      .run();
  },
  { control: getConversionDb },
);
export const replayAdEvents = buffer.watchReplay;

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
  buffer.enqueue({
    created_at: new Date(),
    site_id: input.siteId,
    campaign_id: input.campaignId,
    placement_id: input.placementId,
    slot_key: input.slotKey,
    event_type: input.eventType,
    ip_hash: input.ipHash ?? null,
  });
}

/** 当前广告事件缓冲深度（供可观测性 gauge 上报）。 */
export function adEventBufferDepth(): number {
  return buffer.depth();
}
