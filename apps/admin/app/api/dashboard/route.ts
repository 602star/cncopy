import { defineApi, ok } from '@/lib/api';
import { getDashboardOverview } from '@/lib/dashboard';

export const runtime = 'nodejs';

export const GET = defineApi({
  handler: async ({ db }) => ok(await getDashboardOverview(db)),
});
