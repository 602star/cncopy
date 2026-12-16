import { z } from 'zod';
import { and, eq, assetDistributions as channels, panUploads, projects, type Db } from '@cncopy/db';
import { preferredDownloadRelease } from '@cncopy/services';
import { DistributionStatus, PAN_PROVIDER_LABELS, PanProvider } from '@cncopy/shared/enums';
import { conflict, created, err, notFound, ok, type ApiContext } from './api';
import { writeAuditInTransaction } from './audit';
import { validPanUrl } from './pan-share';
import { panRevision } from './pan-directory';

const provider = z.enum(PanProvider).exclude(['NONE']);
const url = z
  .string()
  .trim()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || validPanUrl(v));
const fields = z.object({
  provider,
  url,
  access_code: z
    .string()
    .trim()
    .nullable()
    .transform((v) => v || null),
  sort_order: z.number().int().min(0).max(9999),
  release_id: z.number().int().positive().optional(),
  revision: z.string().optional(),
});
const createInput = fields.partial().extend({ project_id: z.coerce.number().int().positive() });
const editInput = fields.partial().extend({ status: z.enum(DistributionStatus).optional() });
const batchInput = z.object({
  project_id: z.number().int().positive(),
  release_id: z.number().int().positive().optional(),
  items: z
    .array(
      fields.pick({ provider: true, url: true, access_code: true, revision: true }).extend({
        id: z.number().int().positive().optional(),
        access_code: fields.shape.access_code.optional(),
      }),
    )
    .min(1)
    .max(provider.options.length),
});
type Row = typeof channels.$inferSelect;
type Values = Pick<Row, 'provider' | 'url' | 'access_code' | 'status' | 'sort_order'>;
type Plan = { existing?: Row; values: Values; releaseId?: number };
const invalid = () =>
  err('validation_failed', 400, { message: '请检查网盘类型、分享链接、提取码和优先级。' });
const stale = () => conflict('pan_changed', '渠道或公开版本已变化，请刷新列表后重新核对。');
const duplicate = () => conflict('duplicate_pan', '该项目已存在此网盘渠道，请直接编辑。');

function previousRelease(db: Db, id: number) {
  return (
    db.select().from(panUploads).where(eq(panUploads.distribution_id, id)).get()?.release_id ?? null
  );
}

function emptyPlaceholder(row: Row) {
  return (
    row.provider === 'NONE' &&
    row.status === 'PENDING' &&
    !row.url &&
    !row.access_code &&
    !row.operator_note &&
    !row.sort_order &&
    !row.asset_id &&
    !row.verified_at &&
    !row.pan_health
  );
}

// 三个入口共用同一写入逻辑。先完成整批校验，再在同一事务内写入渠道、上传确认和审计。
function apply(
  db: Db,
  projectId: number,
  ip: string | null,
  { existing, values, releaseId }: Plan,
) {
  const changed =
    existing && (existing.url !== values.url || existing.provider !== values.provider);
  const resetHealth = existing && existing.url !== values.url;
  const patch = {
    ...values,
    ...(resetHealth ? { pan_health: null, verified_at: null } : {}),
    updated_at: new Date(),
  };
  const id = existing
    ? existing.id
    : db
        .insert(channels)
        .values({ ...values, type: 'PAN', project_id: projectId })
        .returning({ id: channels.id })
        .get().id;
  if (existing) db.update(channels).set(patch).where(eq(channels.id, id)).run();
  if (releaseId) {
    const record = { distribution_id: id, release_id: releaseId, confirmed_at: new Date() };
    db.insert(panUploads)
      .values(record)
      .onConflictDoUpdate({ target: panUploads.distribution_id, set: record })
      .run();
  } else if (changed || values.status === 'PENDING') {
    db.delete(panUploads).where(eq(panUploads.distribution_id, id)).run();
  }
  writeAuditInTransaction(db, {
    action: existing ? 'pan_distribution.update' : 'pan_distribution.create',
    entity_type: 'asset_distribution',
    entity_id: id,
    ip,
    before: existing
      ? {
          provider: existing.provider,
          url: existing.url,
          access_code: existing.access_code,
          status: existing.status,
          sort_order: existing.sort_order,
        }
      : null,
    after: { project_id: projectId, ...values, release_id: releaseId },
  });
  return id;
}

export async function writePan({ db, ip, request }: ApiContext, mode: 'create' | 'batch' | number) {
  const raw = await request.json().catch(() => null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return err('invalid_json', 400);
  return db.transaction(
    (tx) => {
      if (typeof mode === 'number') {
        const parsed = editInput.safeParse(raw);
        if (!parsed.success) return invalid();
        const input = parsed.data;
        if (!Object.keys(input).some((k) => k !== 'revision')) return err('no_valid_fields', 400);
        const row = tx.select().from(channels).where(eq(channels.id, mode)).get();
        if (!row) return notFound();
        if (row.type !== 'PAN' || !row.project_id) return err('only_pan_distribution', 400);
        if (
          input.revision !== undefined &&
          input.revision !== panRevision(row, previousRelease(tx, row.id))
        )
          return stale();
        if (
          input.provider &&
          input.provider !== row.provider &&
          tx
            .select({ id: channels.id })
            .from(channels)
            .where(
              and(
                eq(channels.project_id, row.project_id),
                eq(channels.type, 'PAN'),
                eq(channels.provider, input.provider),
              ),
            )
            .get()
        )
          return duplicate();
        const link = input.url === undefined ? row.url : input.url;
        const status = input.status ?? row.status;
        const visible = status === 'READY' || status === 'AUTH_REQUIRED';
        if (visible && !validPanUrl(link))
          return err('url_required_for_ready', 400, {
            message: '就绪或需授权的渠道必须填写分享链接。',
          });
        if (
          input.release_id &&
          (!visible ||
            (row.pan_health === 'dead' && link === row.url) ||
            preferredDownloadRelease(tx, row.project_id)?.id !== input.release_id)
        )
          return stale();
        const values: Values = {
          provider: input.provider ?? row.provider,
          url: link,
          access_code:
            input.access_code === undefined
              ? link === row.url
                ? row.access_code
                : null
              : input.access_code,
          status,
          sort_order: input.sort_order ?? row.sort_order,
        };
        apply(tx, row.project_id, ip, { existing: row, values, releaseId: input.release_id });
        return ok({ ok: true, id: mode });
      }

      const single = mode === 'create' ? createInput.safeParse(raw) : null;
      if (single && !single.success) return invalid();
      const input = single?.data;
      const parsed = batchInput.safeParse(
        input
          ? {
              project_id: input.project_id,
              release_id: input.release_id,
              items: [
                {
                  provider: input.provider ?? 'QUARK',
                  url: input.url ?? null,
                  access_code: input.access_code,
                },
              ],
            }
          : raw,
      );
      if (!parsed.success) return invalid();
      const { project_id: projectId, items, release_id: releaseId } = parsed.data;
      if (!tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).get())
        return notFound('project_not_found');
      if (releaseId && preferredDownloadRelease(tx, projectId)?.id !== releaseId) return stale();
      const rows = tx
        .select()
        .from(channels)
        .where(and(eq(channels.project_id, projectId), eq(channels.type, 'PAN')))
        .all();
      let placeholder = rows.find(emptyPlaceholder);
      const plans: Plan[] = [];
      const seen = new Set<PanProvider>();
      for (const item of items) {
        if (seen.has(item.provider))
          return conflict('duplicate_pan', '同一批中每种网盘只能选择一次。');
        seen.add(item.provider);
        let current = rows.find((r) => r.provider === item.provider);
        if (item.id !== undefined) {
          if (
            !current ||
            current.id !== item.id ||
            item.revision !== panRevision(current, previousRelease(tx, current.id))
          )
            return stale();
          if (
            !item.url ||
            (current.pan_health === 'dead' && item.url === current.url) ||
            !['READY', 'PENDING', 'AUTH_REQUIRED'].includes(current.status)
          ) {
            return conflict(
              'protected_pan',
              PAN_PROVIDER_LABELS[item.provider] + ' 已有配置，请单独编辑。',
            );
          }
        } else if (current) return duplicate();
        else if (placeholder) {
          current = placeholder;
          placeholder = undefined;
        }
        const values: Values = {
          provider: item.provider,
          url: item.url,
          access_code:
            item.access_code === undefined && current?.url === item.url
              ? current.access_code
              : (item.access_code ?? null),
          status: item.url
            ? current?.status === 'AUTH_REQUIRED'
              ? 'AUTH_REQUIRED'
              : 'READY'
            : 'PENDING',
          sort_order: input?.sort_order ?? current?.sort_order ?? 0,
        };
        plans.push({ existing: current, values, releaseId: item.url ? releaseId : undefined });
      }
      const ids = plans.map((plan) => apply(tx, projectId, ip, plan));
      return created(
        input
          ? { ok: true, id: ids[0] }
          : { ok: true, ids, checkable: ids.filter((_, i) => plans[i]?.values.url) },
      );
    },
    { behavior: 'immediate' },
  );
}
