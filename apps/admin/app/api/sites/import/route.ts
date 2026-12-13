import { writeAudit } from '@/lib/audit';
import { badRequest, conflict, created, defineApi } from '@/lib/api';
import {
  importSiteBundle,
  SiteBundleConflictError,
  validateSiteBundle,
} from '@cncopy/site-bundle';

export const runtime = 'nodejs';

interface ImportBody {
  bundle?: unknown;
  onConflict?: 'error' | 'update';
}

/** POST — 校验并导入站点定义包,「导入即可建站」(新站 DRAFT)。 */
export const POST = defineApi({
  handler: async ({ db, request, ip }) => {
    const body = (await request.json().catch(() => null)) as ImportBody | null;
    if (!body || typeof body !== 'object' || body.bundle === undefined) {
      return badRequest('invalid_body');
    }

    const onConflict = body.onConflict === 'update' ? 'update' : 'error';

    const valid = validateSiteBundle(body.bundle);
    if (!valid.ok) {
      return badRequest('validation_failed', valid.errors);
    }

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
        ip,
      });

      return created(result);
    } catch (e) {
      if (e instanceof SiteBundleConflictError) {
        return conflict('conflict', e.message);
      }
      throw e;
    }
  },
});
