import { defineApi, ok, err } from '@/lib/api';
import { parseStatsRange, StatsRangeError } from '@/lib/stats-range';
import { readStatsAsync } from '@/lib/stats';
export const runtime = 'nodejs';
const handle = defineApi({ handler: async ({ db, request }) => {
  try { return ok(await readStatsAsync(db, parseStatsRange(new URL(request.url).searchParams))); }
  catch (error) {
    if (error instanceof StatsRangeError) return err('INVALID_ARGUMENT', 400, { message: error.message });
    throw error;
  }
} });

export async function GET(request: Request) {
  const response = await handle(request);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
