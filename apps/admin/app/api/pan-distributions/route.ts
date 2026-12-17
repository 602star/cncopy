import { defineApi, ok } from '@/lib/api';
import { panDirectory, pagedPan, panProjects } from '@/lib/pan-directory';
import { writePan } from '@/lib/pan-write';

export const runtime = 'nodejs';
export const GET = defineApi({
  handler: ({ db, request }) => {
    const params = new URL(request.url).searchParams;
    if (params.get('view') === 'projects') return ok({ projects: panProjects(db) });
    const id = Number(params.get('project_id'));
    if (id > 0) return ok(panDirectory(db, [id]));
    return ok(pagedPan(db, params));
  },
});
export const POST = defineApi({ handler: (ctx) => writePan(ctx, 'create') });
