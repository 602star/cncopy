import { SystemUpdater } from '@cncopy/updater';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async () => {
    const updater = new SystemUpdater();
    return ok({
      current: updater.getVersionInfo(),
      versions: updater.listVersions(),
    });
  },
});
