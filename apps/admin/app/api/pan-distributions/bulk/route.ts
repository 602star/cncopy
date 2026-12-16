import { z } from 'zod';
import {
  and,
  eq,
  inArray,
  assetDistributions as channels,
  panUploads,
  type Db,
} from '@cncopy/db';
import { preferredDownloadRelease } from '@cncopy/services';
import { conflict, defineApi, err, ok } from '@/lib/api';
import { writeAuditInTransaction } from '@/lib/audit';
import { panRevision } from '@/lib/pan-directory';
import { validPanUrl } from '@/lib/pan-share';

export const runtime = 'nodejs';

const bulkInput = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('confirm'),
    items: z
      .array(
        z.object({
          id: z.number().int().positive(),
          release_id: z.number().int().positive(),
          revision: z.string().optional(),
        }),
      )
      .min(1)
      .max(100),
  }),
  z.object({
    action: z.literal('delete'),
    ids: z.array(z.number().int().positive()).min(1).max(100),
  }),
]);

function previousRelease(db: Db, id: number) {
  return (
    db.select().from(panUploads).where(eq(panUploads.distribution_id, id)).get()?.release_id ?? null
  );
}

const stale = () => conflict('pan_changed', '部分渠道或公开版本已变化，请刷新列表后重试。');

export const POST = defineApi({
  handler: async ({ db, ip, request }) => {
    const raw = await request.json().catch(() => null);
    const parsed = bulkInput.safeParse(raw);
    if (!parsed.success) return err('validation_failed', 400, { message: '批量操作参数不合法。' });

    const data = parsed.data;
    return db.transaction(
      (tx) => {
        if (data.action === 'delete') {
          const ids = [...new Set(data.ids)];
          const rows = tx
            .select()
            .from(channels)
            .where(and(inArray(channels.id, ids), eq(channels.type, 'PAN')))
            .all();
          if (!rows.length) return ok({ ok: true, deleted: 0 });
          const targetIds = rows.map((r) => r.id);
          tx.delete(channels).where(inArray(channels.id, targetIds)).run();
          for (const existing of rows) {
            writeAuditInTransaction(tx, {
              action: 'pan_distribution.delete',
              entity_type: 'asset_distribution',
              entity_id: existing.id,
              before: {
                project_id: existing.project_id,
                provider: existing.provider,
                url: existing.url,
                access_code: existing.access_code,
                status: existing.status,
              },
              ip,
            });
          }
          return ok({ ok: true, deleted: rows.length });
        }

        // action === 'confirm'
        const seen = new Set<number>();
        const plans: { row: typeof channels.$inferSelect; releaseId: number }[] = [];
        for (const item of data.items) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          const row = tx.select().from(channels).where(eq(channels.id, item.id)).get();
          if (!row || row.type !== 'PAN' || !row.project_id) return stale();
          if (
            item.revision !== undefined &&
            item.revision !== panRevision(row, previousRelease(tx, row.id))
          ) {
            return stale();
          }
          const visible = row.status === 'READY' || row.status === 'AUTH_REQUIRED';
          if (
            !visible ||
            row.pan_health === 'dead' ||
            !validPanUrl(row.url) ||
            preferredDownloadRelease(tx, row.project_id)?.id !== item.release_id
          ) {
            return stale();
          }
          plans.push({ row, releaseId: item.release_id });
        }

        const now = new Date();
        for (const { row, releaseId } of plans) {
          const record = { distribution_id: row.id, release_id: releaseId, confirmed_at: now };
          tx.insert(panUploads)
            .values(record)
            .onConflictDoUpdate({ target: panUploads.distribution_id, set: record })
            .run();
          writeAuditInTransaction(tx, {
            action: 'pan_distribution.update',
            entity_type: 'asset_distribution',
            entity_id: row.id,
            ip,
            before: {
              provider: row.provider,
              url: row.url,
              access_code: row.access_code,
              status: row.status,
              sort_order: row.sort_order,
            },
            after: {
              project_id: row.project_id,
              provider: row.provider,
              url: row.url,
              access_code: row.access_code,
              status: row.status,
              sort_order: row.sort_order,
              release_id: releaseId,
            },
          });
        }
        return ok({ ok: true, updated: plans.length });
      },
      { behavior: 'immediate' },
    );
  },
});
