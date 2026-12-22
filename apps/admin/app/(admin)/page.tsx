import { loadDashboardInitialData } from '@/lib/admin-loaders';
import { DashboardClient, type DashboardData } from './dashboard-client';
import type { FleetWorkResult } from './fleet/Work';

export const dynamic = 'force-dynamic';

export default async function Dashboard() {
  const { dashboard, fleet } = await loadDashboardInitialData();
  return (
    <DashboardClient
      initialData={dashboard as unknown as DashboardData}
      initialFleet={fleet as unknown as FleetWorkResult}
    />
  );
}
