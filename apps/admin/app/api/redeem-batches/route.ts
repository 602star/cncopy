import { cardInventory, eq, redeemBatches, redeemCodes, sql } from '@cncopy/db';
import { createRedeemBatch, InvalidRedeemScope } from '@cncopy/services';
import { resolveAppSecret } from '@cncopy/shared/app-secret';
import { writeAudit } from '@/lib/audit';
import { redeemBatchCreateSchema } from '@/lib/validation';
import { created, defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db }) => {
    // 聚合每个批次的已用量与启用数,列表页直接展示兑换进度。
    const list = await db
      .select({
        id: redeemBatches.id,
        name: redeemBatches.name,
        quantity: redeemBatches.quantity,
        sales_channel: redeemBatches.sales_channel,
        note: redeemBatches.note,
        created_at: redeemBatches.created_at,
        api_count: sql<number>`count(${cardInventory.code_id})`,
        issued_count: sql<number>`count(${cardInventory.issued_at})`,
        used_codes: sql<number>`COUNT(CASE WHEN ${redeemCodes.used_count} > 0 THEN 1 END)`,
        invalid_codes: sql<number>`COUNT(CASE WHEN ${redeemCodes.scope_type} = 'site' AND ${redeemCodes.scope_id} <> ${redeemCodes.site_id} THEN 1 END)`,
        total_uses: sql<
          number | null
        >`CASE WHEN COUNT(${redeemCodes.max_uses}) = COUNT(${redeemCodes.id}) THEN SUM(${redeemCodes.max_uses}) END`,
        used_count: sql<number>`COALESCE(SUM(${redeemCodes.used_count}), 0)`,
        enabled_count: sql<number>`COALESCE(SUM(CASE WHEN ${redeemCodes.enabled} = 1 THEN 1 ELSE 0 END), 0)`,
      })
      .from(redeemBatches)
      .leftJoin(redeemCodes, eq(redeemCodes.batch_id, redeemBatches.id))
      .leftJoin(cardInventory, eq(cardInventory.code_id, redeemCodes.id))
      .groupBy(redeemBatches.id)
      .orderBy(redeemBatches.id);
    return ok({ batches: list });
  },
});

export const POST = defineApi({
  body: redeemBatchCreateSchema,
  handler: async ({ db, ip }, d) => {
    const pepper = resolveAppSecret('redeem');
    if (!pepper) return err('redeem_pepper_unconfigured', 503);

    if (
      d.expires_at &&
      Date.parse(d.expires_at) <= Math.max(Date.now(), d.valid_from ? Date.parse(d.valid_from) : 0)
    ) {
      return err('invalid_expiry', 400, { message: '过期时间必须晚于当前时间及生效时间' });
    }
    const cardSecret = d.auto_issue ? resolveAppSecret('card-derivation') : undefined;
    if (d.auto_issue && (!cardSecret || cardSecret.length < 32)) {
      return err('card_secret_unconfigured', 503, { message: '请先配置自动发卡派生密钥' });
    }
    let result;
    try {
      result = createRedeemBatch({
        db,
        cardSecret,
        name: d.name,
        quantity: d.quantity,
        siteId: d.site_id,
        maxUses: d.max_uses ?? null,
        validFrom: d.valid_from ? new Date(d.valid_from) : null,
        expiresAt: d.expires_at ? new Date(d.expires_at) : null,
        scopeType: d.scope_type,
        scopeId: d.scope_id ?? null,
        codePrefix: d.code_prefix ?? null,
        salesChannel: d.sales_channel ?? null,
        note: d.note ?? null,
        createdBy: 'admin',
        codePepper: pepper,
      });
    } catch (error) {
      if (error instanceof InvalidRedeemScope)
        return err('invalid_scope', 400, { message: error.message });
      throw error;
    }

    await writeAudit({
      action: 'redeem_batch.create',
      entity_type: 'redeem_batch',
      entity_id: result.batchId,
      after: {
        name: d.name,
        auto_issue: !!d.auto_issue,
        quantity: d.quantity,
        site_id: d.site_id,
        max_uses: d.max_uses ?? null,
        scope_type: d.scope_type,
        scope_id: d.scope_id ?? null,
      },
      ip,
    });

    return created({ batch_id: result.batchId, codes: result.codes });
  },
});
