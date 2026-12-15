import type { Metadata } from 'next';
import SiteShell from '@/components/SiteShell';
import PageHeader from '@/components/PageHeader';
import StandardPageBody from '@/components/StandardPageBody';
import { buildSiteMetadata } from '@/lib/metadata';
import { loadSiteContent } from '@/lib/site-content';
import { requirePrimarySite, resolvePrimaryForMetadata } from '@/lib/site-context';
import { type BreadcrumbItem } from '@/lib/structured-data';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const site = await resolvePrimaryForMetadata();
  if (!site) return {};
  return buildSiteMetadata(site, { title: '隐私政策', path: '/privacy' });
}

export default async function PrivacyPage() {
  const site = await requirePrimarySite();
  const content = (await loadSiteContent({ id: site.id, slug: site.slug })).privacy;
  const canonical = `https://${site.domain}`;
  const breadcrumb: BreadcrumbItem[] = [
    { name: '首页', url: canonical },
    { name: content.title || '隐私政策' },
  ];

  return (
    <SiteShell site={site} breadcrumb={breadcrumb} path="/privacy">
      <PageHeader title={content.title || '隐私政策'} />
      {content.intro ? (
        <p className="mb-4 text-[var(--color-muted-foreground)]">{content.intro}</p>
      ) : null}
      <StandardPageBody body={content.body} />
      <section className="mt-8 space-y-3 border-t border-[var(--color-border)] pt-6">
        <h2 className="font-display text-xl font-semibold">邮箱账号与版本提醒</h2>
        <p>游客无需登录即可使用下载渠道。使用邮箱登录时，本站保存邮箱地址和登录会话信息，并通过邮件服务发送验证码。登录 Cookie 最长保留 30 天，可退出登录。</p>
        <p>仅在你主动订阅后发送稳定版提醒。可在账号页或邮件中退订，已绑定的下载码不受影响。绑定后本站记录下载码与账号的关联，以便在不同设备使用剩余次数。</p>
      </section>
    </SiteShell>
  );
}
