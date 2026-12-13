import { adSlots, eq } from '@cncopy/db';
import { writeAudit } from '@/lib/audit';
import { defineParamApi, notFound, ok } from '@/lib/api';
import { adSlotUpdateSchema } from '@/lib/validation';

export const runtime = 'nodejs';

/** 更新广告位定义(名称/预留高度/格式白名单/开关),按 slot_key 定位。 */
export const PATCH = defineParamApi<{ key: string }, typeof adSlotUpdateSchema._output>({
  body: adSlotUpdateSchema,
  handler: async ({ db, ip }, { key }, d) => {
    const slotKey = decodeURIComponent(key);

    const existing = await db.select().from(adSlots).where(eq(adSlots.slot_key, slotKey)).limit(1);
    if (!existing[0]) return notFound();

    const updated = await db
      .update(adSlots)
      .set({
        ...(d.name !== undefined ? { name: d.name } : {}),
        ...(d.format !== undefined ? { format: d.format } : {}),
        ...(d.reserved_height !== undefined ? { reserved_height: d.reserved_height } : {}),
        ...(d.allowed_formats !== undefined ? { allowed_formats: d.allowed_formats } : {}),
        ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
      })
      .where(eq(adSlots.slot_key, slotKey))
      .returning();

    const row = updated[0];
    if (!row) return notFound();

    await writeAudit({
      action: 'ad_slot.update',
      entity_type: 'ad_slot',
      entity_id: row.id,
      after: { slot_key: row.slot_key, name: row.name, reserved_height: row.reserved_height, enabled: row.enabled },
      ip,
    });

    return ok(row);
  },
});
