import { NextResponse } from 'next/server';
import { eq } from '@cncopy/db';
import { createDb, assetDistributions } from '@cncopy/db';
import { PAN_PROVIDER_VALUES, PanProvider } from '@cncopy/shared';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

/** 管理员可选择的网盘供应商(排除占位值 NONE)。 */
const SELECTABLE_PROVIDERS = PAN_PROVIDER_VALUES.filter((p) => p !== PanProvider.NONE);

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * PATCH /api/pan-distributions/[id]
 * 更新网盘分发状态:将 PENDING 改为 READY (填入 URL/提取码/网盘类型)。
 */
export async function PATCH(
  request: Request,
  { params }: Params,
): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const distId = Number(id);
  if (!Number.isInteger(distId) || distId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  const db = createDb(getPool());

  const existing = await db
    .select()
    .from(assetDistributions)
    .where(eq(assetDistributions.id, distId))
    .limit(1);
  if (!existing[0]) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const dist = existing[0];

  // 只允许更新 PAN 类型的 PENDING 分发
  if (dist.type !== 'PAN') {
    return NextResponse.json(
      { error: 'only_pan_distribution' },
      { status: 400 },
    );
  }

  const update: Record<string, unknown> = {};

  // 允许更新字段
  const allowedFields = ['url', 'access_code', 'provider', 'status'] as const;
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      update[field] = body[field];
    }
  }

  // 网盘类型校验(避免写入非法 provider)。
  if (update.provider !== undefined) {
    if (!(SELECTABLE_PROVIDERS as readonly string[]).includes(update.provider as string)) {
      return NextResponse.json(
        { error: 'validation_failed', message: '网盘类型不合法' },
        { status: 400 },
      );
    }
  }

  // 如果状态改为 READY，必须提供 URL
  if (
    (update.status === 'READY' || (body.status === 'READY' && !body.url)) &&
    !dist.url &&
    !body.url
  ) {
    return NextResponse.json(
      { error: 'url_required_for_ready' },
      { status: 400 },
    );
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json(
      { error: 'no_valid_fields' },
      { status: 400 },
    );
  }

  await db
    .update(assetDistributions)
    .set(update)
    .where(eq(assetDistributions.id, distId))
    .run();

  await writeAudit({
    action: 'pan_distribution.update',
    entity_type: 'asset_distribution',
    entity_id: distId,
    before: {
      url: dist.url,
      access_code: dist.access_code,
      provider: dist.provider,
      status: dist.status,
    },
    after: update,
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true });
}

/**
 * DELETE /api/pan-distributions/[id]
 * 删除一条网盘(PAN)分发渠道(误建/失效清理)。
 */
export async function DELETE(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const distId = Number(id);
  if (!Number.isInteger(distId) || distId <= 0) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());

  const existing = (
    await db.select().from(assetDistributions).where(eq(assetDistributions.id, distId)).limit(1)
  )[0];
  if (!existing) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  if (existing.type !== 'PAN') {
    return NextResponse.json(
      { error: 'only_pan_distribution' },
      { status: 400 },
    );
  }

  await db.delete(assetDistributions).where(eq(assetDistributions.id, distId)).run();

  await writeAudit({
    action: 'pan_distribution.delete',
    entity_type: 'asset_distribution',
    entity_id: distId,
    before: {
      project_id: existing.project_id,
      provider: existing.provider,
      url: existing.url,
      access_code: existing.access_code,
      status: existing.status,
    },
    ip: clientIp(request),
  });

  return NextResponse.json({ ok: true });
}