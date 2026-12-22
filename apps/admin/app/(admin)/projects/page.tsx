import { loadProjectsInitialData } from '@/lib/admin-loaders';
import { ProjectsClient, type ProjectsInitialData } from './projects-client';

export const dynamic = 'force-dynamic';

export default async function ProjectsPage() {
  const initialData = await loadProjectsInitialData();
  return <ProjectsClient initialData={initialData as unknown as ProjectsInitialData} />;
}
