import { hasAnyChannel, readAlertCenter, readNotifyConfig } from '@cncopy/services';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';
export const GET = defineApi({
  handler: async ({ db }) =>
    ok({ ...readAlertCenter(db), configured: hasAnyChannel(await readNotifyConfig(db)) }, 200, {
      'Cache-Control': 'private, no-store',
    }),
});
