import { defineIdApi, notFound, ok } from '@/lib/api';
import { runSiteHealthCheck } from '@/lib/site-health';

export const runtime = 'nodejs';

export const GET = defineIdApi({
  handler: async ({ db }, siteId) => {
    const report = await runSiteHealthCheck(db, siteId);
    return report ? ok(report) : notFound();
  },
});
