import { z } from 'zod';
import { SystemUpdater } from '@cncopy/updater';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const version = z.string().min(1).max(128);
const rollbackBodySchema = z.union([
  z.strictObject({ version, mode: z.enum(['preview', 'keep']).optional() }),
  z.strictObject({
    version, mode: z.literal('restore'), confirmRestore: z.literal(true),
    snapshotSha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
]);

export const POST = defineApi({
  handler: async ({ request, ip }) => {
    const raw = await request.json().catch(() => null);
    const parsed = rollbackBodySchema.safeParse(raw);
    if (!parsed.success) {
      return err('validation_failed', 400, { message: '请指定要回滚的版本号' });
    }

    try {
      const updater = new SystemUpdater();
      const input = parsed.data;
      if (input.mode === 'preview') return ok(await updater.previewRollback(input.version));
      const task = await updater.startRollback(input.version,
        input.mode === 'restore' ? input.snapshotSha256 : undefined);
      await writeAudit({
        action: 'system.update.rollback',
        entity_type: 'system',
        after: { taskId: task.id, targetVersion: task.targetVersion, fromVersion: task.fromVersion, restoreSnapshot: task.restoreSnapshot?.name },
        ip,
      });
      return ok({ task }, 202);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const status = message.includes('in progress') ? 409 : 400;
      return err('update_rollback_failed', status, { message });
    }
  },
});
