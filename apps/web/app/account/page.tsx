import SiteShell from '@/components/SiteShell';
import MemberPanel from '@/components/MemberPanel';
import { requirePrimarySite } from '@/lib/site-context';

export const dynamic = 'force-dynamic';
export const metadata = { title: '我的账号', robots: { index: false, follow: false } };

export default async function AccountPage() {
  const site = await requirePrimarySite();
  return (
    <SiteShell site={site} path="/account">
      <MemberPanel name={site.nameZh ?? site.projectName ?? site.domain} />
    </SiteShell>
  );
}
