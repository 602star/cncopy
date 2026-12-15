import { createDb } from '@cncopy/db';
import { redeemCode as redeemCodeDb, type RedeemOutcome } from '@cncopy/services';
import { loadPlatformEnv } from '@cncopy/config';
import { normalizeCode } from '@cncopy/shared';
import { getPool } from './db';

/**
 * Web 兑换入口的薄封装:读取 Secret、归一化、注入连接池后调用 db 层事务。
 */

function redeemSecrets(): { pepper: string; ticketSecret: string } | null {
  const env = loadPlatformEnv();
  if (!env.REDEEM_CODE_PEPPER || !env.TICKET_SIGNING_SECRET) return null;
  return { pepper: env.REDEEM_CODE_PEPPER, ticketSecret: env.TICKET_SIGNING_SECRET };
}

export function redeemForSite(input: {
  projectId: number;
  siteId: number;
  assetId: number;
  code: string;
  memberId?: number;
  boundCodeId?: number;
  requestKey?: string;
  conversionVisitId?: number | null;
}): RedeemOutcome | { kind: 'error'; code: 'UPSTREAM_UNAVAILABLE' } {
  const secrets = redeemSecrets();
  if (!secrets) return { kind: 'error', code: 'UPSTREAM_UNAVAILABLE' };

  return redeemCodeDb({
    db: createDb(getPool()),
    projectId: input.projectId,
    siteId: input.siteId,
    assetId: input.assetId,
    memberId: input.memberId,
    boundCodeId: input.boundCodeId,
    normalizedCode: normalizeCode(input.code),
    codePepper: secrets.pepper,
    ticketSecret: secrets.ticketSecret,
    requestKey: input.requestKey,
    conversionVisitId: input.conversionVisitId,
  });
}
