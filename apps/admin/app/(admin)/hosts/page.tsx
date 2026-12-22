import { loadHostsInitialData } from '@/lib/admin-loaders';
import { HostsClient, type HostsInitialData } from './hosts-client';

export const dynamic = 'force-dynamic';

export default async function HostsPage() {
  const initialData = await loadHostsInitialData();
  return <HostsClient initialData={initialData as unknown as HostsInitialData} />;
}
