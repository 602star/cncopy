import { NextResponse } from 'next/server';
import { createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated, clientIp } from '@/lib/auth';
import { writeAudit } from '@/lib/audit';
import {
  importSiteBundle,
  SiteBundleConflictError,
  validateSiteBundle,
} from '@cncopy/site-bundle';

export const runtime = 'nodejs';

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

interface ImportBody {
  bundle?: unknown;
  onConflict?: 'error' | 'update';
}

/** POST — 校验并导入站点定义包,「导入即可建站」(新站 DRAFT)。 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const body = (await request.json().catch(() => null)) as ImportBody | null;
  if (!body || typeof body !== 'object' || body.bundle === undefined) {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  const onConflict = body.onConflict === 'update' ? 'update' : 'error';

  const valid = validateSiteBundle(body.bundle);
  if (!valid.ok) {
    return NextResponse.json(
      { error: 'validation_failed', details: valid.errors },
      { status: 400 },
    );
  }

  const db = createDb(getPool());
  try {
    const result = importSiteBundle(db, valid.bundle, { onConflict });

    await writeAudit({
      action: 'site.import',
      entity_type: 'site',
      entity_id: result.site_id,
      after: {
        domain: result.domain,
        project_id: result.project_id,
        created_site: result.created_site,
        created_project: result.created_project,
      },
      ip: clientIp(request),
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof SiteBundleConflictError) {
      return NextResponse.json({ error: 'conflict', message: err.message }, { status: 409 });
    }
    throw err;
  }
}
