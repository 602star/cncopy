import { createSystemUpdater } from '@/lib/updater';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ request }) => {
    const url = new URL(request.url);
    const channel = url.searchParams.get('channel') ?? undefined;
    try {
      const updater = await createSystemUpdater();
      const result = await updater.checkForUpdate(channel);
      return ok(result);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return err('update_check_failed', 502, { message });
    }
  },
});
