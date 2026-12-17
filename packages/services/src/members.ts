import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import {
  and,
  eq,
  desc,
  inArray,
  downloadTickets as tickets,
  downloadSessions as sessions,
  sites,
  releaseAssets as assets,
  releases,
  gt,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
  type Db,
  memberChallenges as challenges,
  members,
  memberSessions,
  redeemCodes as codes,
} from '@cncopy/db';
import { hashCode, normalizeCode } from '@cncopy/shared';

const minute = 60_000;
export const memberLifetime = 30 * 86400;
const token = () => randomBytes(32).toString('base64url');
const digest = (raw: string) => createHash('sha256').update(raw).digest('hex');
const challenge = (site: number, email: string) =>
  and(eq(challenges.site_id, site), eq(challenges.email, email));
const proof = (secret: string, site: number, email: string, pin: string) =>
  createHmac('sha256', secret)
    .update(JSON.stringify(['member-login', site, email, pin]))
    .digest('hex');

export function issuePin(db: Db, secret: string, site: number, email: string, now = Date.now()) {
  const pin = String(randomInt(1_000_000)).padStart(6, '0');
  const values = {
    digest: proof(secret, site, email, pin),
    attempts: 0,
    expires_at: new Date(now + 10 * minute),
  };
  const result = db
    .insert(challenges)
    .values({ site_id: site, email, ...values })
    .onConflictDoUpdate({
      target: [challenges.site_id, challenges.email],
      set: values,
      setWhere: lte(challenges.expires_at, new Date(now + 9 * minute)),
    })
    .run();
  return result.changes ? pin : null;
}

export function verifyPin(
  db: Db,
  secret: string,
  site: number,
  email: string,
  pin: string,
  now = Date.now(),
) {
  return db.transaction(
    (tx) => {
      const where = challenge(site, email);
      const row = tx.select().from(challenges).where(where).get();
      if (!row || row.expires_at.getTime() <= now || row.attempts >= 5) return null;
      if (!timingSafeEqual(Buffer.from(row.digest), Buffer.from(proof(secret, site, email, pin)))) {
        tx.update(challenges)
          .set({ attempts: row.attempts + 1 })
          .where(where)
          .run();
        return null;
      }
      tx.delete(challenges).where(where).run();
      tx.insert(members).values({ site_id: site, email }).onConflictDoNothing().run();
      const member = tx
        .select()
        .from(members)
        .where(and(eq(members.site_id, site), eq(members.email, email)))
        .get()!;
      const session = token();
      tx.insert(memberSessions)
        .values({
          digest: digest(session),
          member_id: member.id,
          expires_at: new Date(now + memberLifetime * 1000),
        })
        .run();
      return { session, member };
    },
    { behavior: 'immediate' },
  );
}

export function findMember(db: Db, site: number, session?: string) {
  if (!session) return null;
  return (
    db
      .select({ member: members })
      .from(memberSessions)
      .innerJoin(members, eq(members.id, memberSessions.member_id))
      .where(
        and(
          eq(memberSessions.digest, digest(session)),
          gt(memberSessions.expires_at, new Date()),
          eq(members.site_id, site),
        ),
      )
      .get()?.member ?? null
  );
}

export function logoutMember(db: Db, session: string) {
  db.delete(memberSessions)
    .where(eq(memberSessions.digest, digest(session)))
    .run();
}

export function subscribeMember(db: Db, id: number, platforms?: string[]) {
  db.update(members)
    .set({
      platforms,
      subscribed_at: sql`coalesce(${members.subscribed_at},unixepoch())`,
      unsubscribe_key: sql`coalesce(${members.unsubscribe_key},${token()})`,
    })
    .where(eq(members.id, id))
    .run();
}

export function unsubscribeMember(db: Db, site: number, key: string) {
  db.update(members)
    .set({
      subscribed_at: null,
      unsubscribe_key: null,
      pending_release: null,
      retry_at: null,
      attempts: 0,
    })
    .where(and(eq(members.site_id, site), eq(members.unsubscribe_key, key)))
    .run();
}

// 跨站项目码和不限次共享码保持原有使用方式，不能被一个站点的账号独占。
export function bindMemberCode(db: Db, site: number, member: number, raw: string, pepper: string) {
  const now = new Date();
  return (
    db
      .update(codes)
      .set({ member_id: member })
      .where(
        and(
          eq(codes.site_id, site),
          eq(codes.code_hash, hashCode(pepper, normalizeCode(raw))),
          isNull(codes.member_id),
          eq(codes.enabled, true),
          ne(codes.scope_type, 'product'),
          lte(codes.valid_from, now),
          or(isNull(codes.expires_at), gt(codes.expires_at, now)),
          lt(codes.used_count, codes.max_uses),
          sql`EXISTS (SELECT 1 FROM members WHERE id = ${member} AND site_id = ${site})`,
          sql`NOT EXISTS (SELECT 1 FROM card_inventory WHERE code_id = ${codes.id} AND issued_at IS NULL)`,
        ),
      )
      .run().changes === 1
  );
}

export function memberProfile(db: Db, member: typeof members.$inferSelect) {
  const bound = db
    .select({
      id: codes.id,
      prefix: codes.code_prefix,
      tag: releases.tag,
      file: sql<string | null>`case when ${releases.id} is not null then ${assets.name} end`,
      scope: codes.scope_type,
      target: codes.scope_id,
      used: codes.used_count,
      max: codes.max_uses,
      expires: codes.expires_at,
      enabled: codes.enabled,
    })
    .from(codes)
    .innerJoin(sites, eq(sites.id, codes.site_id))
    .leftJoin(
      assets,
      and(
        eq(codes.scope_type, 'asset'),
        eq(assets.id, codes.scope_id),eq(assets.withdrawn,false),
        eq(assets.project_id, sites.project_id),
      ),
    )
    .leftJoin(
      releases,
      and(
        eq(releases.project_id, sites.project_id),
        eq(releases.draft, false),
        inArray(releases.status, ['ACTIVE', 'PRERELEASE']),
        or(
          and(eq(codes.scope_type, 'release'), eq(releases.id, codes.scope_id)),
          eq(releases.id, assets.release_id),
        ),
      ),
    )
    .where(and(eq(codes.member_id, member.id), eq(codes.site_id, member.site_id)))
    .all();
  // 以领取时的账号为准，不能按兑换码当前归属回推历史。
  const history = db
    .select({
      id: tickets.id,
      asset: assets.id,
      file: assets.name,
      tag: releases.tag,
      at: tickets.created_at,
      free: isNull(tickets.code_id).mapWith(Boolean),
      outcome: sql<
        string | null
      >`(select ${sessions.outcome} from ${sessions} where ${sessions.ticket_id}=${tickets.id} and ${sessions.site_id}=${tickets.site_id} order by ${sessions.id} desc limit 1)`,
    })
    .from(tickets)
    .innerJoin(sites, eq(sites.id, tickets.site_id))
    .innerJoin(
      assets,
      and(eq(assets.id, tickets.asset_id), eq(assets.project_id, sites.project_id)),
    )
    .innerJoin(
      releases,
      and(
        eq(releases.id, assets.release_id),
        eq(releases.project_id, sites.project_id),
        eq(releases.draft, false),
        inArray(releases.status, ['ACTIVE', 'PRERELEASE']),
      ),
    )
    .where(and(eq(tickets.site_id, member.site_id), eq(tickets.member_id, member.id)))
    .orderBy(desc(tickets.created_at), desc(tickets.id))
    .limit(20)
    .all();
  return {
    email: member.email,
    subscribed: !!member.subscribed_at,
    platforms: member.platforms,
    bounced: !!member.bounced_at,
    codes: bound,
    history,
  };
}
