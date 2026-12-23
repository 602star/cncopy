import { z } from 'zod';
import { createSystemUpdater } from '@/lib/updater';
import { writeAudit } from '@/lib/audit';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

const applyBodySchema = z
  .object({
    version: z.string().min(1).max(64).optional(),
  })
  .optional();

export const POST = defineApi({
  handler: async ({ request, ip }) => {
    const raw = await request.json().catch(() => ({}));
    const parsed = applyBodySchema.safeParse(raw);
    if (!parsed.success) {
      return err('validation_failed', 400, { message: '版本号参数格式不正确' });
    }

    const targetVersion = parsed.data?.version;
    try {
      const updater = await createSystemUpdater();
      const task = await updater.startApplyUpdate(targetVersion);
      await writeAudit({
        action: 'system.update.apply',
        entity_type: 'system',
        after: { taskId: task.id, targetVersion: task.targetVersion, fromVersion: task.fromVersion },
        ip,
      });
      return ok({ task }, 202);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const status = message.includes('in progress') ? 409 : 400;
      return err('update_apply_failed', status, { message });
    }
  },
});
