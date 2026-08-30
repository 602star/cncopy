import { NextResponse } from 'next/server';
import { adCampaigns, createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { adCampaignCreateSchema, zodIssues } from '@/lib/validation';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

export async function GET(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();
  const db = createDb(getPool());
  const list = await db.select().from(adCampaigns).orderBy(adCampaigns.id);
  return NextResponse.json({ campaigns: list });
}

export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = await request.json().catch(() => null);
  const parsed = adCampaignCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'validation_failed', details: zodIssues(parsed.error) },
      { status: 400 },
    );
  }

  const d = parsed.data;
  const db = createDb(getPool());
  const inserted = await db
    .insert(adCampaigns)
    .values({
      name: d.name,
      type: 'internal',
      target_url: d.target_url ?? null,
      creative: d.creative,
      start_at: d.start_at ? new Date(d.start_at) : null,
      end_at: d.end_at ? new Date(d.end_at) : null,
      priority: d.priority,
      weight: d.weight,
    })
    .returning();

  const row = inserted[0];
  if (!row) return NextResponse.json({ error: 'insert_failed' }, { status: 500 });

  await writeAudit({
    action: 'ad_campaign.create',
    entity_type: 'ad_campaign',
    entity_id: row.id,
    after: { name: d.name, target_url: d.target_url ?? null },
    ip: clientIp(request),
  });

  return NextResponse.json(row, { status: 201 });
}
