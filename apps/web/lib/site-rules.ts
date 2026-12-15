import { cache } from 'react';
import { createDb, eq, siteRules } from '@cncopy/db';
import { getPool } from './db';
export const downloadRules = cache(
  (site: number) =>
    createDb(getPool()).select().from(siteRules).where(eq(siteRules.site_id, site)).get() ?? {
      ads: true,
      direct: true,
      github: true,
      pan: true,
    },
);
