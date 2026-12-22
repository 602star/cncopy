import { getActiveDemoSite } from '@/lib/demo-site';
import { readServiceUsage } from '@cncopy/observability';
import { getPool } from '@/lib/db';
import { defineApi, ok } from '@/lib/api';
import { getDashboardOverview } from '@/lib/dashboard';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db }) =>
    ok({
      ...(await getDashboardOverview(db)),
      services: readServiceUsage(getPool()),
      demoSite: getActiveDemoSite(),
    }),
});
