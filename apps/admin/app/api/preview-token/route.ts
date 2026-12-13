import { contentRevision } from '@cncopy/db';
import { PREVIEW_TTL_MS, previewSecretFromEnv, signPreviewToken } from '@cncopy/shared/preview';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * POST /api/preview-token — 为指定站点签发一个有时效的预览令牌。
 * body: { siteId: number }
 *
 * 仅登录管理员可调用;令牌由 PREVIEW_SECRET(回退 TICKET_SIGNING_SECRET)
 * HMAC 签名,默认 1 小时有效。前端据此拼接 `?preview=<token>` 打开站点预览。
 */
export const POST = defineApi({
  handler: async ({ db, request, ip }) => {
    const body = (await request.json().catch(() => null)) as { siteId?: unknown; revisionId?: unknown } | null;
    const siteId = Number(body?.siteId);
    if (!Number.isSafeInteger(siteId) || siteId <= 0) {
      return err('validation_failed', 400, { message: 'siteId 必须为正整数' });
    }

    const revisionId = body?.revisionId === undefined ? undefined : Number(body.revisionId);
    if (
      revisionId !== undefined &&
      (!Number.isSafeInteger(revisionId) || !contentRevision(db, siteId, revisionId))
    ) {
      return notFound('revision_not_found');
    }
    const expiresAt = Date.now() + PREVIEW_TTL_MS;
    const token = signPreviewToken(previewSecretFromEnv(), siteId, expiresAt, revisionId);

    await writeAudit({
      action: 'site.preview_token',
      entity_type: 'site',
      entity_id: siteId,
      ip,
    });

    return ok({ token, expires_at: new Date(expiresAt).toISOString() });
  },
});
