import { contentRevision, createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { NextResponse } from 'next/server';
import { PREVIEW_TTL_MS, previewSecretFromEnv, signPreviewToken } from '@cncopy/shared/preview';
import { clientIp, isAuthenticated } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/**
 * POST /api/preview-token — 为指定站点签发一个有时效的预览令牌。
 * body: { siteId: number }
 *
 * 仅登录管理员可调用;令牌由 PREVIEW_SECRET(回退 TICKET_SIGNING_SECRET)
 * HMAC 签名,默认 1 小时有效。前端据此拼接 `?preview=<token>` 打开站点预览。
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = (await request.json().catch(() => null)) as { siteId?: unknown; revisionId?: unknown } | null;
  const siteId = Number(body?.siteId);
  if (!Number.isSafeInteger(siteId) || siteId <= 0) {
    return NextResponse.json(
      { error: 'validation_failed', message: 'siteId 必须为正整数' },
      { status: 400 },
    );
  }

  const revisionId = body?.revisionId === undefined ? undefined : Number(body.revisionId);
  if (revisionId !== undefined && (!Number.isSafeInteger(revisionId) ||
    !contentRevision(createDb(getPool()), siteId, revisionId))) {
    return NextResponse.json({ error: 'revision_not_found' }, { status: 404 });
  }
  const expiresAt = Date.now() + PREVIEW_TTL_MS;
  const token = signPreviewToken(previewSecretFromEnv(), siteId, expiresAt, revisionId);

  await writeAudit({
    action: 'site.preview_token',
    entity_type: 'site',
    entity_id: siteId,
    ip: clientIp(request),
  });

  return NextResponse.json({ token, expires_at: new Date(expiresAt).toISOString() });
}
