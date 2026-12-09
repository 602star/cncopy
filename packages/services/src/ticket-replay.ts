import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { eq, ticketIssueReplays, type Db } from '@cncopy/db';

export class TicketReplayConflict extends Error {}
function identity(secret: string, key: string, binding: string) {
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(key)) throw new TicketReplayConflict('INVALID_IDEMPOTENCY_KEY');
  const mac = (value: string) => createHmac('sha256', secret).update(value).digest('hex');
  return { key_hash: mac(`issue-key:${key}`), binding_hash: mac(`issue-binding:${binding}`) };
}
function encryptionKey(secret: string) { return createHmac('sha256', secret).update('ticket-replay-encryption-v1').digest(); }

/** key 是浏览器生成的随机领取凭证；绑定站点、文件和领取方式，不含明文兑换码落库。 */
export function lookupTicketReplay<T>(db: Db, secret: string, key: string | undefined, binding: string): T | null {
  if (!key) return null;
  const ids = identity(secret, key, binding);
  const replay = db.select().from(ticketIssueReplays).where(eq(ticketIssueReplays.key_hash, ids.key_hash)).get();
  if (!replay) return null;
  if (replay.binding_hash !== ids.binding_hash) throw new TicketReplayConflict('IDEMPOTENCY_CONFLICT');
  const [iv, tag, ciphertext] = replay.response_ciphertext.split('.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(secret), Buffer.from(iv!, 'base64url'));
  decipher.setAAD(Buffer.from(`${ids.key_hash}:${ids.binding_hash}`));
  decipher.setAuthTag(Buffer.from(tag!, 'base64url'));
  const json = Buffer.concat([decipher.update(Buffer.from(ciphertext!, 'base64url')), decipher.final()]).toString('utf8');
  const result = JSON.parse(json, (k, value) => k === 'expiresAt' ? new Date(value) : value);
  if (result.expiresAt <= new Date()) throw new TicketReplayConflict('ISSUANCE_EXPIRED');
  return { ...result, replayed: true } as T;
}

export function issueTicketOnce<T extends { kind: string }>(db: Db, secret: string,
  key: string | undefined, binding: string, issue: () => T): T {
  if (!key) return issue(); // 兼容旧客户端；新客户端始终提供 key。
  return db.transaction(tx => {
    const existing = lookupTicketReplay<T>(tx, secret, key, binding);
    if (existing) return existing;
    const result = issue();
    if (result.kind !== 'ok') return result;
    const ids = identity(secret, key, binding);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(secret), iv);
    cipher.setAAD(Buffer.from(`${ids.key_hash}:${ids.binding_hash}`));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(result), 'utf8'), cipher.final()]);
    tx.insert(ticketIssueReplays).values({ ...ids,
      response_ciphertext: `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`,
      expires_at: new Date(Date.now() + 86400_000) }).run();
    return result;
  }, { behavior: 'immediate' });
}

export const freeReplayBinding = (siteId: number, assetId: number, ipHash: string, fpHash: string | null) =>
  `free:${siteId}:${assetId}:${ipHash}:${fpHash ?? ''}`;
