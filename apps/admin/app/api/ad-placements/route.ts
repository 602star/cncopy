import { NextResponse } from 'next/server';
import { adPlacements, createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { adPlacementCreateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const db = createDb(getPool());
  const list = await db.select().from(adPlacements).orderBy(adPlacements.id);
  return NextResponse.json({ placements: list });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = adPlacementCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());
  const inserted = await db
    .insert(adPlacements)
    .values({
      campaign_id: d.campaign_id,
      site_id: d.site_id,
      slot_key: d.slot_key,
      page_rule: d.page_rule ?? null,
      device_rule: d.device_rule ?? null,
    })
    .returning();

  const row = inserted[0];
  if (!row) return NextResponse.json({ error: 'insert_failed' }, { status: 500 });

  await writeAudit({
    action: 'ad_placement.create',
    entity_type: 'ad_placement',
    entity_id: row.id,
    after: { campaign_id: d.campaign_id, site_id: d.site_id, slot_key: d.slot_key },
    ip: clientIp(request),
  });

  return NextResponse.json(row, { status: 201 });
}
