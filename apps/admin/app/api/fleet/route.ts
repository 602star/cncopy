import { z } from 'zod';
import {
  eq,
  and,
  sql,
  workItems,
  projects,
  sites,
  projectPolicy,
  directorySites,
} from '@cncopy/db';
import { enqueue } from '@cncopy/github-sync';
import { defineApi, ok, err } from '@/lib/api';
import { writeAuditInTransaction } from '@/lib/audit';
import { refreshWork, rollout, kinds, workRelease } from '@/lib/fleet';

export const GET = defineApi({
  handler: ({ db, request }) => {
    const p = new URL(request.url).searchParams;
    const page = Math.max(1, Math.floor(Number(p.get('page')) || 1)),
      size = p.has('export') ? 5000 : 20;
    const group = p.get('group') || '',
      kind = p.get('kind') || '';
    const where = sql`from work_items w join projects p on p.id=w.project_id left join project_policy t on t.project_id=p.id
 where w.resolved is null and (${group}='' or p.group_name=${group})`;
    const counts = db.all(sql`select w.kind,count(*) n ${where} group by w.kind`);
    const list =
      db.all(sql`select w.*,${workRelease} release_id,p.key,p.name,p.group_name,t.tier,(select group_concat(domain,', ') from sites where project_id=p.id and status!='DISABLED') domains
 ${where} and (${kind}='' or w.kind=${kind}) order by case t.tier when 'priority' then 0 when 'low' then 2 else 1 end,w.opened,w.project_id,w.kind limit ${size} offset ${(page - 1) * size}`);
    const groups = db.all(
      sql`select group_name name,count(*) n from projects where group_name is not null group by group_name order by group_name`,
    );
    return ok({ counts, list, groups, size });
  },
});
const id = z.number().int().positive();
export const POST = defineApi({
  body: z.discriminatedUnion('action', [
    z.object({ action: z.literal('refresh') }),
    z.object({
      action: z.literal('claim'),
      id,
      kind: z.enum(kinds),
      owner: z.string().trim().max(64),
      expected: z.string().nullable(),
    }),
    z.object({ action: z.literal('retry'), group: z.string().optional() }),
    z.object({
      action: z.literal('policy'),
      group: z.string().trim().min(1),
      tier: z.enum(['priority', 'normal', 'low']).optional(),
      listed: z.boolean().optional(),
    }),
    z.object({ action: z.enum(['launch', 'rollback', 'verify']), batch: z.uuid(), id }),
  ]),
  handler: async ({ db, ip }, body) => {
    if (body.action === 'refresh') return ok({ count: refreshWork(db) });
    if (body.action === 'launch' || body.action === 'rollback' || body.action === 'verify') {
      try {
        await rollout(db, body.batch, body.id, body.action);
        return ok({ count: 1 });
      } catch (e) {
        return err('conflict', 409, { message: (e as Error).message });
      }
    }
    return db.transaction(
      (tx) => {
        let count = 0;
        if (body.action === 'claim') {
          count = tx
            .update(workItems)
            .set({ owner: body.owner || null })
            .where(
              and(
                eq(workItems.project_id, body.id),
                eq(workItems.kind, body.kind),
                sql`resolved is null and owner is ${body.expected}`,
              ),
            )
            .run().changes;
          if (!count) return err('conflict', 409, { message: '待办已变化，请刷新' });
        }
        if (body.action === 'retry') {
          const rows = tx.all<{ id: number }>(
            sql`select id from projects where status='ACTIVE' and sync_status='error' and github_owner<>'' and github_repo<>'' and (${body.group || ''}='' or group_name=${body.group || ''})`,
          );
          for (const row of rows) enqueue(tx, row.id, 'manual');
          count = rows.length;
        }
        if (body.action === 'policy') {
          const members = tx
            .select({ id: projects.id })
            .from(projects)
            .where(eq(projects.group_name, body.group))
            .all();
          for (const { id } of members) {
            if (body.tier) {
              const providers = tx
                .all<{ provider: string }>(
                  sql`select distinct provider from asset_distributions where project_id=${id} and type='PAN' and status!='DISABLED'`,
                )
                .map((r) => r.provider);
              tx.insert(projectPolicy)
                .values({ project_id: id, tier: body.tier, providers })
                .onConflictDoUpdate({ target: projectPolicy.project_id, set: { tier: body.tier } })
                .run();
              tx.update(projects)
                .set({ next_sync_at: new Date() })
                .where(eq(projects.id, id))
                .run();
            }
            if (body.listed !== undefined)
              for (const site of tx
                .select({ id: sites.id })
                .from(sites)
                .where(eq(sites.project_id, id))
                .all())
                tx.insert(directorySites)
                  .values({ site_id: site.id, listed: body.listed })
                  .onConflictDoUpdate({
                    target: directorySites.site_id,
                    set: { listed: body.listed },
                  })
                  .run();
            count++;
          }
        }
        writeAuditInTransaction(tx, {
          ip,
          action: 'fleet.' + body.action,
          entity_type: 'system',
          after: { ...body, count },
        });
        return ok({ count });
      },
      { behavior: 'immediate' },
    );
  },
});
