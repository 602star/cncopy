import { NextResponse } from 'next/server';
import { createDb } from '@cncopy/db';
import { routeGateways } from '@cncopy/services';
import { getPool } from '@/lib/db';
import { withHttpObserve } from '@/lib/observe';

export const dynamic = 'force-dynamic';

export async function GET() {
  return withHttpObserve('/api/router', 'GET', async () => {
    const nodes = routeGateways(createDb(getPool()));
    const headers = { 'Cache-Control': 'no-store' };
    const best = nodes[0];
    if (!best)
      return NextResponse.json({ error: 'no_healthy_nodes', nodes }, { status: 503, headers });
    const { node_id, name, endpoint, region } = best;
    return NextResponse.json(
      { recommended: { node_id, name, endpoint, region }, nodes },
      { headers },
    );
  });
}
