import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  and,
  cardInventory as cards,
  eq,
  gt,
  isNull,
  lte,
  or,
  redeemCodes as codes,
  type Db,
} from '@cncopy/db';
import { hashCode, normalizeCode } from '@cncopy/shared';

export function deriveCard(secret: string, seed: string, prefix: string) {
  const hex = createHmac('sha256', secret)
    .update('card-v1:' + seed)
    .digest('hex')
    .slice(0, 32)
    .toUpperCase();
  return (prefix ? prefix + '-' : '') + hex.match(/.{4}/g)!.join('-');
}

export function verifyCardRequest(
  input: {
    secret: string;
    siteId: number;
    batchId: number;
    timestamp: string;
    key: string;
    body: string;
    signature: string;
  },
  now = Date.now(),
) {
  const { secret, siteId, batchId, timestamp, key, body, signature } = input;
  if (
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(now - Number(timestamp) * 1000) > 300000 ||
    !/^[a-f\d]{64}$/i.test(signature) ||
    !/^[\w.:-]{1,128}$/.test(key)
  )
    return false;
  // 每个批次独立签名密钥，对接方无需持有平台主密钥。
  const batchKey = createHmac('sha256', secret)
    .update('issue-v1:' + siteId + ':' + batchId)
    .digest('hex');
  const expected = createHmac('sha256', batchKey)
    .update([timestamp, key, body].join('\n'))
    .digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export function issueCard(
  db: Db,
  input: {
    siteId: number;
    batchId: number;
    orderId: string;
    key: string;
    secret: string;
    pepper: string;
  },
  now = new Date(),
) {
  const { siteId, batchId, orderId, key, secret, pepper } = input;
  return db.transaction(
    (tx) => {
      const select = () =>
        tx
          .select({
            id: codes.id,
            hash: codes.code_hash,
            batch: codes.batch_id,
            site: codes.site_id,
            order: cards.order_id,
            key: cards.idempotency_key,
            seed: cards.seed,
            prefix: cards.prefix,
          })
          .from(cards)
          .innerJoin(codes, eq(cards.code_id, codes.id));
      const previous = select()
        .where(or(eq(cards.order_id, orderId), eq(cards.idempotency_key, key)))
        .get();
      if (
        previous &&
        (previous.site !== siteId ||
          previous.batch !== batchId ||
          previous.order !== orderId ||
          previous.key !== key)
      ) {
        return { error: 'order_conflict' } as const;
      }
      const row =
        previous ??
        select()
          .where(
            and(
              eq(codes.site_id, siteId),
              eq(codes.batch_id, batchId),
              eq(codes.enabled, true),
              eq(codes.used_count, 0),
              isNull(cards.issued_at),
              lte(codes.valid_from, now),
              or(isNull(codes.expires_at), gt(codes.expires_at, now)),
              or(isNull(codes.max_uses), gt(codes.max_uses, 0)),
            ),
          )
          .orderBy(codes.id)
          .limit(1)
          .get();
      if (!row) return { error: 'out_of_stock' } as const;
      const code = deriveCard(secret, row.seed, row.prefix);
      if (hashCode(pepper, normalizeCode(code)) !== row.hash)
        return { error: 'key_mismatch' } as const;
      if (!previous) {
        tx.update(cards)
          .set({ order_id: orderId, idempotency_key: key, issued_at: now })
          .where(eq(cards.code_id, row.id))
          .run();
      }
      return { code, order_id: orderId, batch_id: batchId } as const;
    },
    { behavior: 'immediate' },
  );
}
