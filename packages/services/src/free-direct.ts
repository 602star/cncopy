import { validConversionVisitId } from '@cncopy/db';
import { issueTicketOnce, freeReplayBinding } from './ticket-replay';
import { createHmac } from 'node:crypto';
import {
  and,
  asc,
  DEFAULT_SETTINGS,
  downloadTickets,
  eq,
  freeQuotaGrants,
  gte,
  inArray,
  releaseAssets,
  releases,
  settings,
  SETTINGS_KEYS,
  type Db,
} from '@cncopy/db';
import {
  DEFAULT_MAX_REQUESTS,
  ErrorCode,
  generateTicketToken,
  hashTicketToken,
  ReleaseStatus,
  TICKET_TTL_MS,
  ticketExpiresAt,
} from '@cncopy/shared';

export type FreeDirectScope = 'global' | 'site';

export interface FreeDirectConfig {
  enabled: boolean;
  /** 滑动窗口周期（天），如 7=每周、30=每月。 */
  windowDays: number;
  /** 单访客（Cookie / 指纹）每周期免费次数。 */
  maxUses: number;
  /** 单真实 IP 每周期兜底上限（0 表示与 maxUses 相同）。 */
  ipMaxUses: number;
  /** global=多站全局共享；site=单站独立。 */
  scope: FreeDirectScope;
  /** 允许免费直链的最大文件体积（MB，0=不限）。 */
  maxFileMb: number;
  /** 是否开启 Cloudflare Turnstile 人机校验。 */
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
  turnstileSecretKey: string;
}

/** 供前端页面渲染的公开配置（不含 Secret Key）。 */
export interface PublicFreeDirectConfig {
  enabled: boolean;
  windowDays: number;
  maxUses: number;
  maxFileMb: number;
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
}

const FREE_DIRECT_SETTING_KEYS = [
  SETTINGS_KEYS.FREE_DIRECT_ENABLED,
  SETTINGS_KEYS.FREE_DIRECT_WINDOW_DAYS,
  SETTINGS_KEYS.FREE_DIRECT_MAX_USES,
  SETTINGS_KEYS.FREE_DIRECT_IP_MAX_USES,
  SETTINGS_KEYS.FREE_DIRECT_SCOPE,
  SETTINGS_KEYS.FREE_DIRECT_MAX_FILE_MB,
  SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_ENABLED,
  SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_SITE_KEY,
  SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_SECRET_KEY,
] as const;

function parseBool(raw: string | undefined): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes' || v === 'on';
}

function parseIntClamped(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt((raw ?? '').trim(), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** 从 settings 表读取免费高速直链配置（缺失项自动回退 DEFAULT_SETTINGS）。 */
export function readFreeDirectConfig(db: Db): FreeDirectConfig {
  const rows = db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(inArray(settings.key, [...FREE_DIRECT_SETTING_KEYS]))
    .all();

  const map: Record<string, string> = {};
  for (const k of FREE_DIRECT_SETTING_KEYS) {
    map[k] = DEFAULT_SETTINGS[k];
  }
  for (const row of rows) {
    map[row.key] = row.value;
  }

  const scopeRaw = (map[SETTINGS_KEYS.FREE_DIRECT_SCOPE] ?? 'global').trim().toLowerCase();
  const scope: FreeDirectScope = scopeRaw === 'site' ? 'site' : 'global';

  const turnstileSiteKey = (
    map[SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_SITE_KEY] ||
    process.env.TURNSTILE_SITE_KEY ||
    ''
  ).trim();
  const turnstileSecretKey = (
    map[SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_SECRET_KEY] ||
    process.env.TURNSTILE_SECRET_KEY ||
    ''
  ).trim();

  return {
    enabled: parseBool(map[SETTINGS_KEYS.FREE_DIRECT_ENABLED]),
    windowDays: parseIntClamped(map[SETTINGS_KEYS.FREE_DIRECT_WINDOW_DAYS], 7, 1, 365),
    maxUses: parseIntClamped(map[SETTINGS_KEYS.FREE_DIRECT_MAX_USES], 1, 1, 1000),
    ipMaxUses: parseIntClamped(map[SETTINGS_KEYS.FREE_DIRECT_IP_MAX_USES], 3, 0, 10000),
    scope,
    maxFileMb: parseIntClamped(map[SETTINGS_KEYS.FREE_DIRECT_MAX_FILE_MB], 0, 0, 102400),
    turnstileEnabled: parseBool(map[SETTINGS_KEYS.FREE_DIRECT_TURNSTILE_ENABLED]),
    turnstileSiteKey,
    turnstileSecretKey,
  };
}

/** 提取可下发到前端浏览器的公开配置（剥离 Secret Key）。 */
export function toPublicFreeDirectConfig(cfg: FreeDirectConfig): PublicFreeDirectConfig {
  const turnstileReady =
    cfg.turnstileEnabled && cfg.turnstileSiteKey.length > 0 && cfg.turnstileSecretKey.length > 0;
  return {
    enabled: cfg.enabled,
    windowDays: cfg.windowDays,
    maxUses: cfg.maxUses,
    maxFileMb: cfg.maxFileMb,
    turnstileEnabled: turnstileReady,
    turnstileSiteKey: turnstileReady ? cfg.turnstileSiteKey : '',
  };
}

/**
 * 对访客身份维度做加盐 HMAC-SHA256（域隔离，避免不同维度摘要碰撞）。
 * 不落明文 IP / 指纹 / Cookie。
 */
export function hashVisitorIdentity(
  secret: string,
  namespace: 'vid' | 'fp' | 'ip',
  value: string,
): string {
  return createHmac('sha256', secret).update(`${namespace}:${value}`).digest('hex');
}

export interface IssueFreeDirectInput {
  db: Db;
  projectId: number;
  siteId: number;
  assetId: number;
  visitorIdHash: string;
  /** 浏览器指纹 HMAC 摘要；若前端未提供则为 null（此时 IP 维度降级为严格等于 maxUses）。 */
  fpHash: string | null;
  ipHash: string;
  ticketSecret: string;
  requestKey?: string;
  memberId?: number;
  conversionVisitId?: number | null;
  config: FreeDirectConfig;
  now?: Date;
  ttlMs?: number;
  maxRequests?: number;
}

export type IssueFreeDirectOutcome =
  | {
      kind: 'ok';
      replayed?: boolean;
      ticket: string;
      expiresAt: Date;
      maxRequests: number;
      ticketId: number;
      assetId: number;
      remaining: number;
      limit: number;
      windowDays: number;
    }
  | {
      kind: 'error';
      code:
        | typeof ErrorCode.FREE_DIRECT_DISABLED
        | typeof ErrorCode.ASSET_NOT_FOUND
        | typeof ErrorCode.FREE_DIRECT_FILE_TOO_LARGE
        | typeof ErrorCode.FREE_DIRECT_QUOTA_EXCEEDED
        | typeof ErrorCode.TICKET_INVALID;
      remaining?: number;
      limit?: number;
      windowDays?: number;
      nextAvailableAt?: Date;
      maxFileMb?: number;
    };

/**
 * 免费高速直链签发（单事务原子校验配额 + 签发 Ticket + 落库领取记录）。
 *
 * 校验维度（滑动窗口 `now - windowDays * 86400s`）：
 * 1. 单访客维度：`max(visitor_id_hash 次数, fp_hash 次数) < config.maxUses`
 * 2. 单 IP 兜底维度：`ip_hash 次数 < effectiveIpLimit`
 *    - 有浏览器指纹时：`effectiveIpLimit = ipMaxUses > 0 ? max(ipMaxUses, maxUses) : maxUses`
 *    - 无浏览器指纹时：降级为 `maxUses`（防脚本故意不传指纹绕过单访客限制）
 */
function issueFreeDirectTicketOnce(input: IssueFreeDirectInput): IssueFreeDirectOutcome {
  const {
    db,
    projectId,
    siteId,
    assetId,
    visitorIdHash,
    fpHash,
    ipHash,
    ticketSecret,
    config,
  } = input;

  if (!config.enabled) {
    return { kind: 'error', code: ErrorCode.FREE_DIRECT_DISABLED };
  }

  const now = input.now ?? new Date();
  const ttlMs = input.ttlMs ?? TICKET_TTL_MS;
  const maxRequests = input.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const windowMs = config.windowDays * 86_400_000;
  const windowStart = new Date(now.getTime() - windowMs);
  const effectiveIpLimit =
    fpHash && config.ipMaxUses > 0 ? Math.max(config.ipMaxUses, config.maxUses) : config.maxUses;

  return db.transaction((tx) => {
    // 1. 资产归属与发布状态校验（跨租户隔离）
    const asset = tx
      .select({
        id: releaseAssets.id,
        project_id: releaseAssets.project_id,
        size: releaseAssets.size,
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
      return { kind: 'error', code: ErrorCode.ASSET_NOT_FOUND } as IssueFreeDirectOutcome;
    }

    // 2. 可选最大文件体积限制
    if (config.maxFileMb > 0 && asset.size > config.maxFileMb * 1024 * 1024) {
      return {
        kind: 'error',
        code: ErrorCode.FREE_DIRECT_FILE_TOO_LARGE,
        maxFileMb: config.maxFileMb,
      } as IssueFreeDirectOutcome;
    }

    // 3. 滑动窗口内各维度领取记录查询
    const scopeFilter = config.scope === 'site' ? eq(freeQuotaGrants.site_id, siteId) : undefined;

    const queryGrants = (cond: ReturnType<typeof eq>) =>
      tx
        .select({ created_at: freeQuotaGrants.created_at })
        .from(freeQuotaGrants)
        .where(
          scopeFilter
            ? and(scopeFilter, cond, gte(freeQuotaGrants.created_at, windowStart))
            : and(cond, gte(freeQuotaGrants.created_at, windowStart)),
        )
        .orderBy(asc(freeQuotaGrants.created_at))
        .all();

    const visitorGrants = queryGrants(eq(freeQuotaGrants.visitor_id_hash, visitorIdHash));
    const fpGrants = fpHash ? queryGrants(eq(freeQuotaGrants.fp_hash, fpHash)) : [];
    const ipGrants = queryGrants(eq(freeQuotaGrants.ip_hash, ipHash));

    const visitorUsed = Math.max(visitorGrants.length, fpGrants.length);
    const visitorBlocked = visitorUsed >= config.maxUses;
    const ipBlocked = ipGrants.length >= effectiveIpLimit;

    if (visitorBlocked || ipBlocked) {
      // 计算所有触发限制的维度中最晚恢复的时间点
      let nextMs = 0;
      const consider = (grants: Array<{ created_at: Date }>, limit: number) => {
        if (grants.length >= limit && limit > 0) {
          const pivot = grants[grants.length - limit];
          if (pivot) {
            const unlockAt = pivot.created_at.getTime() + windowMs;
            if (unlockAt > nextMs) nextMs = unlockAt;
          }
        }
      };
      consider(visitorGrants, config.maxUses);
      if (fpHash) consider(fpGrants, config.maxUses);
      consider(ipGrants, effectiveIpLimit);

      return {
        kind: 'error',
        code: ErrorCode.FREE_DIRECT_QUOTA_EXCEEDED,
        remaining: 0,
        limit: config.maxUses,
        windowDays: config.windowDays,
        nextAvailableAt: nextMs > 0 ? new Date(nextMs) : new Date(now.getTime() + windowMs),
      } as IssueFreeDirectOutcome;
    }

    // 4. 签发高速直链 Ticket（code_id = NULL）并写入配额记录
    const token = generateTicketToken();
    const expiresAt = ticketExpiresAt(now, ttlMs);
    const inserted = tx
      .insert(downloadTickets)
      .values({
        member_id: input.memberId ?? null,
        token_hash: hashTicketToken(ticketSecret, token),
        conversion_visit_id: validConversionVisitId(tx, siteId, input.conversionVisitId),
        code_id: null,
        site_id: siteId,
        asset_id: assetId,
        expires_at: expiresAt,
        max_requests: maxRequests,
        status: 'ACTIVE',
      })
      .returning({ id: downloadTickets.id })
      .get();

    if (!inserted) {
      return { kind: 'error', code: ErrorCode.TICKET_INVALID } as IssueFreeDirectOutcome;
    }

    tx.insert(freeQuotaGrants)
      .values({
        site_id: siteId,
        asset_id: assetId,
        ticket_id: inserted.id,
        visitor_id_hash: visitorIdHash,
        fp_hash: fpHash,
        ip_hash: ipHash,
        created_at: now,
      })
      .run();

    const remaining = Math.max(
      0,
      Math.min(config.maxUses - (visitorUsed + 1), effectiveIpLimit - (ipGrants.length + 1)),
    );

    return {
      kind: 'ok',
      ticket: token,
      expiresAt,
      maxRequests,
      ticketId: inserted.id,
      assetId,
      remaining,
      limit: config.maxUses,
      windowDays: config.windowDays,
    } as IssueFreeDirectOutcome;
  }, { behavior: 'immediate' });
}


export function issueFreeDirectTicket(input: IssueFreeDirectInput): IssueFreeDirectOutcome {
  return issueTicketOnce(input.db, input.ticketSecret, input.requestKey,
    freeReplayBinding(input.siteId, input.assetId, input.ipHash, input.fpHash), () => issueFreeDirectTicketOnce(input));
}
