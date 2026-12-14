import { checkPanLinks } from '@cncopy/services';
import { z } from 'zod';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

export const POST = defineApi({
  body: z.object({
    ids: z.array(z.number().int().positive()).max(50).optional(),
    markInvalid: z.boolean().optional(),
  }),
  handler: async ({ db }, body) => ok(await checkPanLinks(db, body)),
});
