import { NextResponse } from 'next/server';
import { createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import { exportSiteBundle, serializeSiteBundle, SiteBundleExportError } from '@cncopy/site-bundle';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

/** GET — 导出站点定义包(project+site+hosts+theme/seo/analytics+content)作为附件下载。 */
export async function GET(request: Request, { params }: Params): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const siteId = Number(id);
  if (!Number.isInteger(siteId)) return NextResponse.json({ error: 'invalid_id' }, { status: 400 });

  const db = createDb(getPool());
  try {
    const bundle = await exportSiteBundle(db, { siteId, draft: new URL(request.url).searchParams.get('draft') === '1' }, 'admin');
    const filename = `${bundle.site.domain}.site-bundle.json`;

    await writeAudit({
      action: 'site.export',
      entity_type: 'site',
      entity_id: siteId,
      after: { domain: bundle.site.domain, hosts: bundle.hosts.length },
      ip: clientIp(request),
    });

    return new NextResponse(serializeSiteBundle(bundle), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    if (err instanceof SiteBundleExportError) {
      return NextResponse.json({ error: 'not_found' }, { status: 404 });
    }
    throw err;
  }
}
