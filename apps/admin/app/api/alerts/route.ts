import {
  preferredDownloadRelease,
  hasAnyChannel,
  readAlertCenter,
  readNotifyConfig,
} from '@cncopy/services';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';
export const GET = defineApi({
  handler: async ({ db }) => {
    const center = readAlertCenter(db);
    const alerts = center.alerts.map((alert) => {
      const match = /^platform:release:(\d+)$/.exec(alert.fingerprint);
      if (!match || alert.status !== 'firing') return alert;
      const project = Number(match[1]);
      const release = preferredDownloadRelease(db, project);
      return {
        ...alert,
        href: '/releases?project_id=' + project + (release ? '&release=' + release.id : ''),
      };
    });
    return ok({ ...center, alerts, configured: hasAnyChannel(await readNotifyConfig(db)) }, 200, {
      'Cache-Control': 'private, no-store',
    });
  },
});
