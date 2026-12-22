import { loadSitesInitialData } from '@/lib/admin-loaders';
import { SitesClient, type SitesInitialData } from './sites-client';

export const dynamic = 'force-dynamic';

export default async function SitesPage() {
  const initialData = await loadSitesInitialData();
  return <SitesClient initialData={initialData as unknown as SitesInitialData} />;
}
