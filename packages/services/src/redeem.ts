import { randomBytes } from 'node:crypto';
import { deriveCard } from './card-issuance';
import { cardInventory, validConversionVisitId } from '@cncopy/db';
import { issueTicketOnce } from './ticket-replay';
import { and, eq, gt, inArray, isNull, lt, lte, or, sql, type Db } from '@cncopy/db';
import {
  codePrefix,
  DEFAULT_MAX_REQUESTS,
  ErrorCode,
  generateCode,
  generateTicketToken,
  hashCode,
  hashTicketToken,
  isCodeInValidityWindow,
  normalizeCode,
  normalizePrefix,
  ReleaseStatus,
  scopeMatches,
  TICKET_TTL_MS,
  ticketExpiresAt,
  type RedeemScopeType,
} from '@cncopy/shared';
import {
  sites,
  downloadTickets,
  redeemBatches,
  redeemCodes,
  releaseAssets,
  releases,
} from '@cncopy/db';

/**
 * 兑换码 → Download Ticket 的事务编排(依据 V1_IMPLEMENTATION_PLAN.md §8.3 / §21.4)。
 *
 * 关键不变量:
 * - 单事务内完成 lookup → validate → atomic used_count+1 → create ticket;
 * - used_count 递增用「条件 UPDATE + changes 判断」实现原子门闩,禁止
 *   SELECT→判断→UPDATE 的竞态路径(§8.3);
 * - 完整兑换码/Ticket 明文只在本函数返回时出现一次,DB 只存 HMAC 摘要。
 */

export interface RedeemInput {
  db: Db;
  projectId: number;
  siteId: number;
  assetId: number;
  /** 已归一化(大写、去分隔符)的兑换码。 */
  normalizedCode: string;
  memberId?: number;
  boundCodeId?: number;
  /** HMAC pepper(§8.2),仅存于环境/Secret Manager。 */
  codePepper: string;
  /** Ticket 签名密钥,仅存于环境/Secret Manager。 */
  ticketSecret: string;
  requestKey?: string;
  conversionVisitId?: number | null;
  now?: Date;
  ttlMs?: number;
  maxRequests?: number;
}

export type RedeemOutcome =
  | {
      kind: 'ok';
      replayed?: boolean;
      /** 明文 Ticket token,只在此处返回一次。 */
      ticket: string;
      expiresAt: Date;
      maxRequests: number;
      ticketId: number;
      codeId: number;
      assetId: number;
    }
  | { kind: 'error'; code: ErrorCode };

function redeemCodeOnce(input: RedeemInput): RedeemOutcome {
  const {
    db,
    projectId,
    siteId,
    assetId,
    normalizedCode,
    codePepper,
    ticketSecret,
  } = input;
  const now = input.now ?? new Date();
  const ttlMs = input.ttlMs ?? TICKET_TTL_MS;
  const maxRequests = input.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const codeHash = hashCode(codePepper, normalizedCode);

  return db.transaction((tx) => {
    // 资产归属校验:asset 必须属于当前站点所属 project(§0.3 #12 跨租户隔离)。
    const asset = tx
      .select({
        id: releaseAssets.id,
        release_id: releaseAssets.release_id,
        project_id: releaseAssets.project_id,
      })
      .from(releaseAssets)
      .innerJoin(releases, eq(releaseAssets.release_id, releases.id))
      .where(
        and(
          eq(releaseAssets.withdrawn, false), eq(releaseAssets.id, assetId),
          eq(releases.draft, false),
          inArray(releases.status, [ReleaseStatus.ACTIVE, ReleaseStatus.PRERELEASE]),
        ),
      )
      .get();
    if (!asset || asset.project_id !== projectId) {
      return { kind: 'error', code: ErrorCode.ASSET_NOT_FOUND } as RedeemOutcome;
    }

    const code = tx.select().from(redeemCodes).where(input.boundCodeId != null
      ? eq(redeemCodes.id, input.boundCodeId)
      : eq(redeemCodes.code_hash, codeHash)).get();
    if (!code || (input.boundCodeId != null && !code.member_id) ||
      (code.member_id != null && (input.memberId !== code.member_id || siteId !== code.site_id))) {
      return { kind: 'error', code: ErrorCode.REDEEM_INVALID } as RedeemOutcome;
    }

    if (!isCodeInValidityWindow(code, now)) {
      const expired = code.expires_at !== null && now.getTime() > code.expires_at.getTime();
      return {
        kind: 'error',
        code: expired ? ErrorCode.REDEEM_EXPIRED : ErrorCode.REDEEM_INVALID,
      } as RedeemOutcome;
    }
    // product 范围是“项目级”授权,跨站点有效;只有非 product 码才受 site_id 约束。
    // (scopeMatches 已对 product 校验 code.scope_id === target.projectId)
    if (code.scope_type !== 'product' && code.site_id !== siteId) {
      return { kind: 'error', code: ErrorCode.REDEEM_SCOPE_MISMATCH } as RedeemOutcome;
    }
    if (!scopeMatches(code, { siteId, assetId, releaseId: asset.release_id, projectId })) {
      return { kind: 'error', code: ErrorCode.REDEEM_SCOPE_MISMATCH } as RedeemOutcome;
    }

    // 原子门闩:满足全部条件才 +1;changes=0 说明次数已耗尽或状态已变。
    const updated = tx
      .update(redeemCodes)
      .set({ used_count: sql`${redeemCodes.used_count} + 1` })
      .where(
        and(
          eq(redeemCodes.id, code.id),
          eq(redeemCodes.enabled, true),
          or(isNull(redeemCodes.valid_from), lte(redeemCodes.valid_from, now)),
          or(isNull(redeemCodes.expires_at), gt(redeemCodes.expires_at, now)),
          or(isNull(redeemCodes.max_uses), lt(redeemCodes.used_count, redeemCodes.max_uses)),
        ),
      )
      .run();
    if (updated.changes !== 1) {
      return { kind: 'error', code: ErrorCode.REDEEM_LIMIT_REACHED } as RedeemOutcome;
    }

    const token = generateTicketToken();
    const expiresAt = ticketExpiresAt(now, ttlMs);
    const inserted = tx
      .insert(downloadTickets)
      .values({
        member_id: input.memberId ?? null,
        token_hash: hashTicketToken(ticketSecret, token),
        conversion_visit_id: validConversionVisitId(tx, siteId, input.conversionVisitId),
        code_id: code.id,
        site_id: siteId,
        asset_id: assetId,
        expires_at: expiresAt,
        max_requests: maxRequests,
        status: 'ACTIVE',
      })
      .returning({ id: downloadTickets.id })
      .get();

    if (!inserted) {
      return { kind: 'error', code: ErrorCode.TICKET_INVALID } as RedeemOutcome;
    }

    return {
      kind: 'ok',
      ticket: token,
      expiresAt,
      maxRequests,
      ticketId: inserted.id,
      codeId: code.id,
      assetId,
    } as RedeemOutcome;
  }, { behavior: 'immediate' });
}

export interface CreateBatchInput {
  cardSecret?: string;
  db: Db;
  name: string;
  quantity: number;
  siteId: number;
  maxUses: number | null;
  validFrom: Date | null;
  expiresAt: Date | null;
  scopeType: RedeemScopeType;
  scopeId: number | null;
  /** 可选:码前缀(如 VIP),生成 `VIP-XXXX-...` 格式;留空则纯随机 hex。 */
  codePrefix?: string | null;
  salesChannel: string | null;
  note: string | null;
  createdBy: string | null;
  codePepper: string;
}

export class InvalidRedeemScope extends Error {
  constructor() {
    super('授权范围与站点不匹配，请重新选择站点、版本或文件');
  }
}

export interface CreateBatchResult {
  batchId: number;
  /** 人工批次的明文只返回一次，自动发卡批次返回空数组。 */
  codes: string[];
}

/**
 * 生成一批兑换码并入库(依据 §21.2 / §21.3)。
 * 人工批次仅存摘要和前缀。自动批次另存随机种子，签名发卡时使用独立密钥派生明文。
 */
export function createRedeemBatch(input: CreateBatchInput): CreateBatchResult {
  const { db, codePepper, ...rest } = input;
  return db.transaction((tx) => {
    const site = tx
      .select({ project: sites.project_id })
      .from(sites)
      .where(eq(sites.id, rest.siteId))
      .get();
    const target = rest.scopeId;
    if (!site) throw new InvalidRedeemScope();
    // 同一事务内校验完整归属链，避免生成不能兑换的库存。
    const valid =
      rest.scopeType === 'site'
        ? target === null || target === rest.siteId
        : !target
          ? false
          : rest.scopeType === 'product'
            ? target === site.project
            : rest.scopeType === 'release'
              ? tx
                  .select({ id: releases.id })
                  .from(releases)
                  .where(and(eq(releases.id, target), eq(releases.project_id, site.project)))
                  .get()
              : rest.scopeType === 'asset' &&
                tx
                  .select({ id: releaseAssets.id })
                  .from(releaseAssets)
                  .innerJoin(releases, eq(releases.id, releaseAssets.release_id))
                  .where(
                    and(
                      eq(releaseAssets.id, target),
                      eq(releaseAssets.withdrawn, false),
                      eq(releaseAssets.project_id, site.project),
                      eq(releases.project_id, site.project),
                    ),
                  )
                  .get();
    if (!valid) throw new InvalidRedeemScope();
    const inserted = tx
      .insert(redeemBatches)
      .values({
        name: rest.name,
        quantity: rest.quantity,
        sales_channel: rest.salesChannel,
        note: rest.note,
        created_by: rest.createdBy,
      })
      .returning({ id: redeemBatches.id })
      .get();

    if (!inserted) {
      throw new Error('create_redeem_batch_failed');
    }
    const batchId = inserted.id;

    const inventory = new Map<string, { seed: string; prefix: string }>();
    const prefix = normalizePrefix(rest.codePrefix);
    const codes: string[] = [];
    const validFrom = rest.validFrom ?? new Date();
    const rows: typeof redeemCodes.$inferInsert[] = [];
    for (let i = 0; i < rest.quantity; i += 1) {
      const seed = rest.cardSecret ? randomBytes(16).toString('hex') : '';
      const plaintext = rest.cardSecret ? deriveCard(rest.cardSecret, seed, prefix) : generateCode(16, rest.codePrefix);
      const normalized = normalizeCode(plaintext);
      const hash = hashCode(codePepper, normalized);
      if (rest.cardSecret) inventory.set(hash, { seed, prefix });
      else codes.push(plaintext);
      rows.push({
        site_id: rest.siteId,
        code_hash: hash,
        code_prefix: codePrefix(normalized),
        max_uses: rest.maxUses,
        valid_from: validFrom,
        expires_at: rest.expiresAt,
        scope_type: rest.scopeType,
        scope_id: rest.scopeId,
        enabled: true,
        batch_id: batchId,
      });
    }

    // 单次多行 INSERT,避免逐条插入在大批量下的 O(N) 往返与写锁开销。
    // 分块插入:SQLite 单条语句参数数量有上限(~32766),5000 行 × 10 列会超限。
    const CHUNK = 1000; // 每块 1000 行 × 10 列 = 10000 参数,远低于上限。
    for (let start = 0; start < rows.length; start += CHUNK) {
      const insert = tx.insert(redeemCodes).values(rows.slice(start, start + CHUNK));
      if (!rest.cardSecret) insert.run();
      else {
        const saved = insert.returning({ code_id: redeemCodes.id, hash: redeemCodes.code_hash }).all();
        tx.insert(cardInventory).values(saved.map(({code_id, hash}) => ({ code_id, ...inventory.get(hash)! }))).run();
      }
    }

    return { batchId, codes };
  });
}

export interface InspectRedeemInput {
  assetId?: number;
  db: Db;
  siteId: number;
  normalizedCode: string;
  codePepper: string;
  now?: Date;
}

export type InspectRedeemOutcome =
  | {
      kind: 'ok';
      replayed?: boolean;
      applicable: boolean | null;
      codePrefix: string;
      enabled: boolean;
      inWindow: boolean;
      validFrom: Date | null;
      expiresAt: Date | null;
      usedCount: number;
      maxUses: number | null;
      /** null 表示不限次 */
      remainingUses: number | null;
      scopeType: RedeemScopeType;
    }
  | { kind: 'not_found' };

/**
 * 只读查询兑换码状态（剩余次数 / 有效期 / 启用状态），绝不消耗使用次数。
 * 严格限定当前站点 site_id，防止跨站探测。
 */
export function inspectRedeemCode(input: InspectRedeemInput): InspectRedeemOutcome {
  const { db, siteId, normalizedCode, codePepper } = input;
  const now = input.now ?? new Date();
  const codeHash = hashCode(codePepper, normalizedCode);

  const row = db
    .select({
      code_prefix: redeemCodes.code_prefix,
      enabled: redeemCodes.enabled,
      valid_from: redeemCodes.valid_from,
      expires_at: redeemCodes.expires_at,
      used_count: redeemCodes.used_count,
      max_uses: redeemCodes.max_uses,
      scope_type: redeemCodes.scope_type,
      scope_id: redeemCodes.scope_id,
    })
    .from(redeemCodes)
    .where(
      and(
        eq(redeemCodes.code_hash, codeHash),
        eq(redeemCodes.site_id, siteId),
        isNull(redeemCodes.member_id),
      ),
    )
    .limit(1)
    .get();

  if (!row) return { kind: 'not_found' };

  const asset =
    input.assetId === undefined
      ? null
      : db
          .select({ releaseId: releases.id, projectId: releases.project_id })
          .from(releaseAssets)
          .innerJoin(releases, eq(releases.id, releaseAssets.release_id))
          .innerJoin(sites, eq(sites.project_id, releases.project_id))
          .where(
            and(
              eq(sites.id, siteId),
              eq(releaseAssets.id, input.assetId),
              eq(releaseAssets.project_id, releases.project_id),
              eq(releaseAssets.withdrawn, false),
              eq(releases.draft, false),
              inArray(releases.status, ['ACTIVE', 'PRERELEASE']),
            ),
          )
          .get();
  const applicable =
    input.assetId === undefined
      ? null
      : !!asset && scopeMatches(row, { ...asset, siteId, assetId: input.assetId });
  const inWindow = isCodeInValidityWindow(row, now);
  const remainingUses = row.max_uses === null ? null : Math.max(0, row.max_uses - row.used_count);

  return {
    kind: 'ok',
    applicable,
    codePrefix: row.code_prefix,
    enabled: row.enabled,
    inWindow,
    validFrom: row.valid_from,
    expiresAt: row.expires_at,
    usedCount: row.used_count,
    maxUses: row.max_uses,
    remainingUses,
    scopeType: row.scope_type,
  };
}

export function redeemCode(input: RedeemInput): RedeemOutcome {
  const identity = input.boundCodeId != null ? 'bound:' + input.boundCodeId : input.normalizedCode;
  const owner = input.memberId ? ':member:' + input.memberId : '';
  return issueTicketOnce(input.db, input.ticketSecret, input.requestKey,
    `redeem:${input.siteId}:${input.assetId}:${identity}${owner}`, () => redeemCodeOnce(input));
}
