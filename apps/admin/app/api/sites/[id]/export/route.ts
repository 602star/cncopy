import { NextResponse } from 'next/server';
import { writeAudit } from '@/lib/audit';
import { defineIdApi, notFound, rawResponse } from '@/lib/api';
import { exportSiteBundle, serializeSiteBundle, SiteBundleExportError } from '@cncopy/site-bundle';

export const runtime = 'nodejs';

/** GET — 导出站点定义包(project+site+hosts+theme/seo/analytics+content)作为附件下载。 */
export const GET = defineIdApi({
  handler: async ({ db, request, ip }, siteId) => {
    try {
      const bundle = await exportSiteBundle(
        db,
        { siteId, draft: new URL(request.url).searchParams.get('draft') === '1' },
        'admin',
      );
      const filename = `${bundle.site.domain}.site-bundle.json`;

      await writeAudit({
        action: 'site.export',
        entity_type: 'site',
        entity_id: siteId,
        after: { domain: bundle.site.domain, hosts: bundle.hosts.length },
        ip,
      });

      return rawResponse(
        new NextResponse(serializeSiteBundle(bundle), {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="${filename}"`,
          },
        }),
      );
    } catch (e) {
      if (e instanceof SiteBundleExportError) return notFound();
      throw e;
    }
  },
});
