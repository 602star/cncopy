import { NextResponse } from 'next/server';
import { adSlots, createDb, eq } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { adSlotUpdateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** 更新广告位定义(名称/预留高度/格式白名单/开关),按 slot_key 定位。 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ key: string }> },
): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { key } = await params;
  const slotKey = decodeURIComponent(key);

  const body = await request.json().catch(() => null);
  const parsed = adSlotUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());

  const existing = await db.select().from(adSlots).where(eq(adSlots.slot_key, slotKey)).limit(1);
  if (!existing[0]) return NextResponse.json({ error: 'not_found' }, { status: 404 });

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
  if (!row) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  await writeAudit({
    action: 'ad_slot.update',
    entity_type: 'ad_slot',
    entity_id: row.id,
    after: { slot_key: row.slot_key, name: row.name, reserved_height: row.reserved_height, enabled: row.enabled },
    ip: clientIp(request),
  });

  return NextResponse.json(row);
}
