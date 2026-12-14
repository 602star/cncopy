import { defineApi, err, ok } from '@/lib/api';
import { writeAudit } from '@/lib/audit';
import { getPool } from '@/lib/db';
import { eventQueues, replayIsolated } from '@/lib/event-queues';

export const runtime = 'nodejs';
const generation = () => Number(getPool().pragma('user_version', { simple: true }));
export const GET = defineApi({ handler: async () => ok({ queues: eventQueues(generation()) }) });
export const POST = defineApi({
  handler: async ({ request, ip }) => {
    const body = await request.json().catch(() => null);
    if (typeof body?.name !== 'string')
      return err('validation_failed', 400, { message: '请选择队列' });
    let moved: number;
    try {
      moved = replayIsolated(body.name, generation());
    } catch {
      return err('queue_unavailable', 409, { message: '队列不可用，请检查服务和队列文件' });
    }
    await writeAudit({
      action: 'events.replay',
      entity_type: 'system',
      after: { queue: body.name, moved },
      ip,
    });
    return ok({ moved });
  },
});
