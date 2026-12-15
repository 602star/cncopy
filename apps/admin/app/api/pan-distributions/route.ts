import { and, asc, eq, assetDistributions, projects } from '@cncopy/db';
import {
  DistributionStatus,
  DistributionType,
  isSafeHttpUrl,
  PAN_PROVIDER_VALUES,
  PanProvider,
} from '@cncopy/shared';
import { writeAudit } from '@/lib/audit';
import { created, defineApi, err, ok } from '@/lib/api';

import { projectColumns } from '@/lib/project-columns';

export const runtime = 'nodejs';

/** 管理员可选择的网盘供应商(排除占位值 NONE)。 */
const SELECTABLE_PROVIDERS = PAN_PROVIDER_VALUES.filter((p) => p !== PanProvider.NONE);

export const GET = defineApi({
  handler: async ({ db }) => {
    // 项目级网盘(PAN)渠道列表,联表取项目名。
    const dists = await db
      .select({
        id: assetDistributions.id,
        project_id: assetDistributions.project_id,
        type: assetDistributions.type,
        provider: assetDistributions.provider,
        url: assetDistributions.url,
        access_code: assetDistributions.access_code,
        status: assetDistributions.status,
        sort_order: assetDistributions.sort_order,
        pan_health: assetDistributions.pan_health,
        verified_at: assetDistributions.verified_at,
        project_name: projects.name,
      })
      .from(assetDistributions)
      .leftJoin(projects, eq(assetDistributions.project_id, projects.id))
      .where(eq(assetDistributions.type, DistributionType.PAN))
      .orderBy(asc(assetDistributions.id));

    // 供「新增网盘」选择的项目列表。
    const projectRows = await db
      .select(projectColumns)
      .from(projects)
      .orderBy(asc(projects.name));

    return ok({ distributions: dists, projects: projectRows });
  },
});

/**
 * POST /api/pan-distributions
 * 为指定项目新增一条网盘(PAN)分发渠道(项目级)。
 * body: { project_id, provider?, url?, access_code? }。
 */
export const POST = defineApi({
  handler: async ({ db, request, ip }) => {
    const body = (await request.json().catch(() => null)) as {
      project_id?: unknown;
      provider?: unknown;
      url?: unknown;
      access_code?: unknown;
      sort_order?: unknown;
    } | null;

    const projectId = Number(body?.project_id);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      return err('invalid_project_id', 400, { message: '请选择项目' });
    }

    const provider = typeof body?.provider === 'string' ? body.provider : PanProvider.QUARK;
    if (!(SELECTABLE_PROVIDERS as readonly string[]).includes(provider)) {
      return err('validation_failed', 400, { message: '网盘类型不合法' });
    }

    const url = typeof body?.url === 'string' && body.url.trim() ? body.url.trim() : null;
    const accessCode =
      typeof body?.access_code === 'string' && body.access_code.trim()
        ? body.access_code.trim()
        : null;

    if (url && !isSafeHttpUrl(url)) {
      return err('validation_failed', 400, { message: '网盘链接不合法（仅支持 http/https）' });
    }

    const order = body?.sort_order ?? 0;
    if (typeof order !== 'number' || !Number.isInteger(order) || order < 0 || order > 9999) {
      return err('validation_failed', 400, { message: '优先级应为 0 到 9999 的整数' });
    }

    // 有链接 → READY；否则 PENDING。
    const status = url ? DistributionStatus.READY : DistributionStatus.PENDING;

    const project = (await db.select().from(projects).where(eq(projects.id, projectId)).limit(1))[0];
    if (!project) return err('project_not_found', 404, { message: '项目不存在' });

    // 同一项目 + 同一网盘类型只保留一条，避免重复。
    const dup = await db
      .select({ id: assetDistributions.id })
      .from(assetDistributions)
      .where(
        and(
          eq(assetDistributions.project_id, projectId),
          eq(assetDistributions.type, DistributionType.PAN),
          eq(assetDistributions.provider, provider as PanProvider),
        ),
      )
      .limit(1);
    if (dup[0]) {
      return err('duplicate_pan', 409, { message: '该项目已存在此网盘渠道，请直接编辑' });
    }

    const inserted = await db
      .insert(assetDistributions)
      .values({
        project_id: projectId,
        type: DistributionType.PAN,
        provider: provider as PanProvider,
        url,
        access_code: accessCode,
        status: status as DistributionStatus,
        sort_order: order,
      })
      .returning();

    const row = inserted[0];
    if (!row) return err('create_failed', 500);

    await writeAudit({
      action: 'pan_distribution.create',
      entity_type: 'asset_distribution',
      entity_id: row.id,
      after: { project_id: projectId, provider, url, access_code: accessCode, status },
      ip,
    });

    return created({ ok: true, id: row.id });
  },
});
