import { z } from 'zod';
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  sql,
  sites,
  releases,
  searchVisits as v,
  mailEvents as e,
  members as m,
  downloadFeedback as f,
  auditLogs as logs,
} from '@cncopy/db';
import { defineApi, ok, conflict, badRequest } from '@/lib/api';
import { writeAuditInTransaction } from '@/lib/audit';

const query = z.object({
  mode: z.enum(['mail', 'feedback', 'search']),
  site: z.coerce.number().int().nonnegative().default(0),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  feedback: z.coerce.number().int().nonnegative().default(0),
  filter: z.enum(['all', 'pending', 'repeat', 'failed', 'empty']).default('all'),
});
const size = 25;
export const GET = defineApi({
  handler: ({ db, request }) => {
    const params = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!params.success) return badRequest('invalid_query');
    const { mode, site, page, feedback, filter } = params.data;
    const skip = (page - 1) * size;
    if (mode === 'search') {
      const where = and(
        site ? eq(v.site_id, site) : undefined,
        gte(v.created_at, new Date(Date.now() - 30 * 86400000)),
      );
      const metrics = {
        total: sql<number>`count(*)`,
        empty: sql<number>`coalesce(sum(${v.empty}),0)`,
        converted: sql<number>`coalesce(sum(${v.converted}),0)`,
      };
      const total = db.select(metrics).from(v).where(where).get();
      const rows = db
        .select({ term: v.term, ...metrics })
        .from(v)
        .where(where)
        .groupBy(v.term)
        .having(filter === 'empty' ? gt(metrics.empty, 0) : undefined)
        .orderBy(desc(filter === 'empty' ? metrics.empty : metrics.total), v.term)
        .limit(size + 1)
        .offset(skip)
        .all();
      return ok({ mode, total, rows: rows.slice(0, size), more: rows.length > size });
    }
    if (mode === 'mail') {
      const rows = db
        .select({
          id: e.id,
          domain: sites.domain,
          at: e.created_at,
          tag: releases.tag,
          release: e.release_id,
          address: sql<
            string | null
          >`case when ${m.email} is not null then substr(${m.email},1,1)||'***'||substr(${m.email},instr(${m.email},'@')) end`,
          member: e.member_id,
          status: e.status,
          reason: e.reason,
          bounced: m.bounced_at,
          attempts: m.attempts,
          retry: m.retry_at,
          pending: m.pending_release,
          subscribed: m.subscribed_at,
          latest: sql<number>`(select id from mail_events x where x.member_id=${e.member_id} order by id desc limit 1)`,
        })
        .from(e)
        .innerJoin(sites, eq(sites.id, e.site_id))
        .leftJoin(releases, eq(releases.id, e.release_id))
        .leftJoin(m, and(eq(m.id, e.member_id), eq(m.site_id, e.site_id)))
        .where(
          and(
            site ? eq(e.site_id, site) : undefined,
            filter === 'failed' ? inArray(e.status, ['failed', 'bounced']) : undefined,
          ),
        )
        .orderBy(desc(e.id))
        .limit(size + 1)
        .offset(skip)
        .all();
      return ok({ mode, rows: rows.slice(0, size), more: rows.length > size });
    }
    const rows = db
      .select({
        id: f.id,
        domain: sites.domain,
        target: f.target,
        reports: f.reports,
        reason: f.reason,
        at: f.updated_at,
        resolved: f.resolved_at,
        project: sites.project_id,
      })
      .from(f)
      .innerJoin(sites, eq(sites.id, f.site_id))
      .where(
        and(
          site ? eq(f.site_id, site) : undefined,
          feedback ? eq(f.id, feedback) : undefined,
          filter === 'pending'
            ? isNull(f.resolved_at)
            : filter === 'repeat'
              ? gt(f.reports, 1)
              : undefined,
        ),
      )
      .orderBy(sql`${f.resolved_at} is not null`, desc(f.updated_at), desc(f.id))
      .limit(size + 1)
      .offset(skip)
      .all();
    return ok({
      mode,
      more: rows.length > size,
      rows: rows.slice(0, size).map((row) => {
        const history = db
          .select({ at: logs.created_at, data: logs.after })
          .from(logs)
          .where(
            and(
              eq(logs.entity_type, 'download_feedback'),
              eq(logs.entity_id, row.id),
              eq(logs.action, 'download_feedback.resolve'),
            ),
          )
          .orderBy(desc(logs.id))
          .limit(20)
          .all();
        const pan = /^网盘 #(\d+)/.exec(row.target);
        const match = /^版本 (.+?)(?: · #(\d+) .*)?$/.exec(row.target);
        const release = match
          ? db
              .select({ id: releases.id })
              .from(releases)
              .where(and(eq(releases.project_id, row.project), eq(releases.tag, match[1]!)))
              .orderBy(desc(releases.id))
              .get()
          : null;
        const href = pan
          ? '/pan?pan=' + pan[1]
          : release
            ? '/releases?release=' + release.id + '&asset=' + (match?.[2] ?? '')
            : '/releases';
        return { ...row, history, href };
      }),
    });
  },
});

export const POST = defineApi({
  body: z.object({
    id: z.number().int().positive(),
    action: z.enum(['retry', 'bounce', 'resume']),
  }),
  handler: ({ db, ip }, { id, action }) =>
    db.transaction(
      (tx) => {
        const stale = () => conflict('mail_changed', '投递状态已变化，请刷新后重试');
        const event = tx.select().from(e).where(eq(e.id, id)).get();
        if (!event?.member_id || !event.release_id) return stale();
        const member = tx
          .select()
          .from(m)
          .where(and(eq(m.id, event.member_id), eq(m.site_id, event.site_id)))
          .get();
        if (
          !member ||
          tx
            .select({ id: e.id })
            .from(e)
            .where(eq(e.member_id, member.id))
            .orderBy(desc(e.id))
            .get()?.id !== id
        )
          return stale();
        if (action === 'retry') {
          if (
            event.status !== 'failed' ||
            !member.subscribed_at ||
            member.bounced_at ||
            member.pending_release !== event.release_id ||
            member.attempts < 4 ||
            !member.retry_at ||
            +member.retry_at > Date.now()
          )
            return stale();
          tx.update(m).set({ attempts: 0, retry_at: null }).where(eq(m.id, member.id)).run();
        } else {
          if ((action === 'resume') !== !!member.bounced_at) return stale();
          tx.update(m)
            .set({
              bounced_at: action === 'bounce' ? new Date() : null,
              ...(action === 'resume' ? { attempts: 0, retry_at: null } : {}),
            })
            .where(eq(m.id, member.id))
            .run();
        }
        tx.insert(e)
          .values({
            site_id: event.site_id,
            member_id: member.id,
            release_id: event.release_id,
            status: action === 'retry' ? 'queued' : action === 'bounce' ? 'bounced' : 'resumed',
            reason: '管理员操作',
          })
          .run();
        writeAuditInTransaction(tx, {
          action: 'member_mail.' + action,
          entity_type: 'system',
          entity_id: id,
          after: { member_id: member.id, site_id: member.site_id },
          ip,
        });
        return ok({ id });
      },
      { behavior: 'immediate' },
    ),
});
