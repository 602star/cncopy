import { defineApi, ok } from '@/lib/api';
import { panDirectory } from '@/lib/pan-directory';
import { writePan } from '@/lib/pan-write';

export const runtime = 'nodejs';
export const GET = defineApi({ handler: ({ db }) => ok(panDirectory(db)) });
export const POST = defineApi({ handler: (ctx) => writePan(ctx, 'create') });
