import { z } from 'zod';
import { eq, desc, sql, rolloutSites, importRows as rows, type Db } from '@cncopy/db';
import { defineApi, ok, err } from '@/lib/api';
import { confirmBatch, preview, kickIntake } from '@/lib/intake';
import { createHash } from 'node:crypto';
function snapshot(db: Db, batch: string) {
  const items = db.select().from(rows).where(eq(rows.batch, batch)).orderBy(rows.line).all();
  return {
    batch,
    token: createHash('sha256').update(JSON.stringify(items)).digest('hex'),
    items: items.map(({ input, state, line, detail, site_id }) => ({
      input,
      state,
      line,
      detail,
      site_id,
    })),
  };
}
export const GET = defineApi({
  handler: ({ db, request }) => {
    const batches = db
      .select({ id: rows.batch, time: sql<number>`max(updated)` })
      .from(rows)
      .groupBy(rows.batch)
      .orderBy(desc(sql`max(updated)`))
      .limit(50)
      .all();
    const batch = new URL(request.url).searchParams.get('batch') || batches[0]?.id || '';
    const siteStates = db.all<{ site_id: number; status: string }>(
      sql`select s.id site_id,s.status from sites s join import_rows r on r.site_id=s.id where r.batch=${batch}`,
    );
    return ok({
      siteStates,
      ...snapshot(db, batch),
      batches,
      rollouts: db.select().from(rolloutSites).where(eq(rolloutSites.batch, batch)).all(),
    });
  },
});
export const POST = defineApi({
  body: z.discriminatedUnion('action', [
    z.object({
      action: z.literal('preview'),
      inputs: z.array(z.unknown()).min(1).max(500),
      batch: z.uuid().optional(),
    }),
    z.object({ action: z.literal('confirm'), batch: z.uuid(), token: z.string() }),
  ]),
  handler: ({ db, ip }, body) => {
    if (body.action === 'preview') {
      if (body.batch) {
        const old = snapshot(db, body.batch);
        if (old.items.length !== body.inputs.length || old.items.some((r) => r.state === 'queued'))
          return err('conflict', 409, { message: '请保留原清单行数，并等待当前批次处理结束' });
      }
      const batch = preview(db, body.inputs, body.batch);
      return ok({ batch });
    }
    const count = db.transaction(
      (tx) =>
        snapshot(tx, body.batch).token === body.token ? confirmBatch(tx, body.batch, ip) : null,
      { behavior: 'immediate' },
    );
    if (count === null) return err('conflict', 409, { message: '预览已变化，请刷新后核对' });
    kickIntake(db);
    return ok({ batch: body.batch, count });
  },
});
