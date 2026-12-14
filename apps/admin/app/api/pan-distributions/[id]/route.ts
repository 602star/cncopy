import { eq, assetDistributions } from '@cncopy/db';
import { DistributionStatus, isSafeHttpUrl, PAN_PROVIDER_VALUES, PanProvider } from '@cncopy/shared';
import { writeAudit } from '@/lib/audit';
import { defineIdApi, err, notFound, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** 管理员可选择的网盘供应商(排除占位值 NONE)。 */
const SELECTABLE_PROVIDERS = PAN_PROVIDER_VALUES.filter((p) => p !== PanProvider.NONE);

/**
 * PATCH /api/pan-distributions/[id]
 * 更新网盘分发状态:将 PENDING 改为 READY (填入 URL/提取码/网盘类型)。
 */
export const PATCH = defineIdApi({
  positive: true,
  handler: async ({ db, request, ip }, id) => {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return err('invalid_json', 400);
    }

    const existing = await db
      .select()
      .from(assetDistributions)
      .where(eq(assetDistributions.id, id))
      .limit(1);
    if (!existing[0]) return notFound();

    const dist = existing[0];

    // 只允许更新 PAN 类型的分发
    if (dist.type !== 'PAN') {
      return err('only_pan_distribution', 400);
    }

    const update: Record<string, unknown> = {};

    // 允许更新字段
    const allowedFields = ['url', 'access_code', 'provider', 'status', 'sort_order'] as const;
    for (const field of allowedFields) {
      if (body[field] !== undefined) {
        update[field] = body[field];
      }
    }

    // 网盘类型校验(避免写入非法 provider)。
    if (update.provider !== undefined) {
      if (!(SELECTABLE_PROVIDERS as readonly string[]).includes(update.provider as string)) {
        return err('validation_failed', 400, { message: '网盘类型不合法' });
      }
    }

    if (body.sort_order !== undefined && (!Number.isInteger(body.sort_order) || body.sort_order < 0 || body.sort_order > 9999)) {
      return err('validation_failed', 400, { message: '优先级应为 0 到 9999 的整数' });
    }
    if (body.status !== undefined && !Object.values(DistributionStatus).includes(body.status)) {
      return err('validation_failed', 400);
    }
    if (body.url !== undefined) {
      if (body.url !== null && !isSafeHttpUrl(body.url)) return err('validation_failed', 400, { message:'网盘链接不合法' });
      update.url = body.url?.trim() ?? null;
      if (update.url !== dist.url) {
        update.verified_at = null;
        update.pan_health = null;
      }
    }
    if (body.access_code != null && typeof body.access_code !== 'string') return err('validation_failed',400);
    if (['READY','AUTH_REQUIRED'].includes(body.status ?? dist.status) &&
      !isSafeHttpUrl(body.url === undefined ? dist.url : body.url)) {
      return err('url_required_for_ready', 400);
    }

    if (Object.keys(update).length === 0) {
      return err('no_valid_fields', 400);
    }

    await db.update(assetDistributions).set({...update, updated_at:new Date()}).where(eq(assetDistributions.id, id)).run();

    await writeAudit({
      action: 'pan_distribution.update',
      entity_type: 'asset_distribution',
      entity_id: id,
      before: {
        url: dist.url,
        access_code: dist.access_code,
        provider: dist.provider,
        status: dist.status,
      },
      after: update,
      ip,
    });

    return ok({ ok: true });
  },
});

/**
 * DELETE /api/pan-distributions/[id]
 * 删除一条网盘(PAN)分发渠道(误建/失效清理)。
 */
export const DELETE = defineIdApi({
  positive: true,
  handler: async ({ db, ip }, id) => {
    const existing = (await db.select().from(assetDistributions).where(eq(assetDistributions.id, id)).limit(1))[0];
    if (!existing) return notFound();
    if (existing.type !== 'PAN') return err('only_pan_distribution', 400);

    await db.delete(assetDistributions).where(eq(assetDistributions.id, id)).run();

    await writeAudit({
      action: 'pan_distribution.delete',
      entity_type: 'asset_distribution',
      entity_id: id,
      before: {
        project_id: existing.project_id,
        provider: existing.provider,
        url: existing.url,
        access_code: existing.access_code,
        status: existing.status,
      },
      ip,
    });

    return ok({ ok: true });
  },
});
