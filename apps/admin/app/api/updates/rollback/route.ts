import { z } from 'zod';
import { SystemUpdater } from '@cncopy/updater';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const rollbackBodySchema = z.object({
  version: z.string().min(1).max(64),
});

export const POST = defineApi({
  handler: async ({ request, ip }) => {
    const raw = await request.json().catch(() => null);
    const parsed = rollbackBodySchema.safeParse(raw);
    if (!parsed.success) {
      return err('validation_failed', 400, { message: '请指定要回滚的版本号' });
    }

    try {
      const updater = new SystemUpdater();
      const task = await updater.startRollback(parsed.data.version);
      await writeAudit({
        action: 'system.update.rollback',
        entity_type: 'system',
        after: { taskId: task.id, targetVersion: task.targetVersion, fromVersion: task.fromVersion },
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
