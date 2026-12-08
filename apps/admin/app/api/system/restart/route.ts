import { SystemUpdater } from '@cncopy/updater';
import { writeAudit } from '@/lib/audit';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const POST = defineApi({
  handler: async ({ ip }) => {
    const updater = new SystemUpdater();
    const result = updater.requestRestart();
    await writeAudit({
      action: 'system.restart',
      entity_type: 'system',
      after: result,
      ip,
    });
    return ok({ restarting: true, generation: result.generation }, 202);
  },
});
