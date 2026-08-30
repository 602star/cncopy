import { createDb, redeemCode as redeemCodeDb, type RedeemOutcome } from '@cncopy/db';
import { normalizeCode } from '@cncopy/shared';
import { getPool } from './db';

/**
 * Web 兑换入口的薄封装:读取 Secret、归一化、注入连接池后调用 db 层事务。
 */

function redeemSecrets(): { pepper: string; ticketSecret: string } | null {
  const pepper = process.env.REDEEM_CODE_PEPPER;
  const ticketSecret = process.env.TICKET_SIGNING_SECRET;
  if (!pepper || !ticketSecret) return null;
  return { pepper, ticketSecret };
}

export function redeemForSite(input: {
  projectId: number;
  siteId: number;
  assetId: number;
  code: string;
}): RedeemOutcome | { kind: 'error'; code: 'UPSTREAM_UNAVAILABLE' } {
  const secrets = redeemSecrets();
  if (!secrets) return { kind: 'error', code: 'UPSTREAM_UNAVAILABLE' };

  return redeemCodeDb({
    db: createDb(getPool()),
    projectId: input.projectId,
    siteId: input.siteId,
    assetId: input.assetId,
    normalizedCode: normalizeCode(input.code),
    codePepper: secrets.pepper,
    ticketSecret: secrets.ticketSecret,
  });
}
