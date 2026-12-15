import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createConnection,
  createDb,
  migrationsFolder,
  members,
  memberChallenges,
  settings,
  sites,
  siteHosts,
  projects,
  releases,
  releaseAssets,
  redeemCodes,
  eq,
  SETTINGS_KEYS as K,
} from '@cncopy/db';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { hashCode } from '@cncopy/shared';
import {
  bindMemberCode,
  findMember,
  issuePin,
  logoutMember,
  memberProfile,
  subscribeMember,
  unsubscribeMember,
  verifyPin,
} from './members';
import { deliverUpdates } from './member-mail';
import { redeemCode } from './redeem';

const email = 'reader@example.test';
function fixture() {
  const db = createDb(createConnection(':memory:'));
  migrate(db, { migrationsFolder: migrationsFolder() });
  db.insert(projects).values({ key: 'test', name: 'App' }).run();
  db.insert(sites).values({ domain: 'app.test', project_id: 1, status: 'ACTIVE' }).run();
  db.insert(sites).values({ domain: 'other.test', project_id: 1, status: 'ACTIVE' }).run();
  db.insert(siteHosts).values({ site_id: 1, hostname: 'app.test' }).run();
  return db;
}

test('邮箱登录按站隔离，限制重发与猜测，验证码只能使用一次，退出使会话失效', () => {
  const db = fixture();
  const verify = (pin: string, site = 1) => verifyPin(db, 'secret', site, email, pin);
  const pin = issuePin(db, 'secret', 1, email)!;
  assert.match(pin, /^\d{6}$/);
  assert.equal(issuePin(db, 'secret', 1, email), null);
  assert.equal(verify(pin, 2), null);
  for (let i = 0; i < 5; i++) assert.equal(verify('invalid'), null);
  assert.equal(verify(pin), null);
  const next = issuePin(db, 'secret', 1, email, Date.now() + 61000)!;
  const login = verify(next)!;
  assert.equal(verify(next), null);
  assert.equal(db.select().from(memberChallenges).all().length, 0);
  assert.equal(findMember(db, 1, login.session)?.email, email);
  assert.equal(findMember(db, 2, login.session), null);
  logoutMember(db, login.session);
  assert.equal(findMember(db, 1, login.session), null);
  const expired = issuePin(db, 'secret', 1, email, Date.now() - 610000)!;
  assert.equal(verify(expired), null);
});

test('绑定不扣次数，拒绝跨站绑定、抢绑、原码匿名使用及未绑定 ID 兑换，重复领取不多扣', () => {
  const db = fixture();
  db.insert(members)
    .values([
      { site_id: 1, email },
      { site_id: 1, email: 'two@site.test' },
      { site_id: 2, email },
    ])
    .run();
  db.insert(releases).values({ project_id: 1, tag: 'v1' }).run();
  db.insert(releaseAssets)
    .values({
      release_id: 1,
      project_id: 1,
      name: 'test.zip',
      size: 124,
      browser_download_url: 'local://test',
    })
    .run();
  for (const raw of ['TEST1', 'TEST2'])
    db.insert(redeemCodes)
      .values({ site_id: 1, code_prefix: 'TEST', code_hash: hashCode('pepper', raw), max_uses: 3 })
      .run();
  const bind = (site: number, id: number) => bindMemberCode(db, site, id, 'TEST1', 'pepper');
  assert.equal(bind(2, 3), false);
  assert.equal(bind(1, 3), false);
  assert.equal(bind(1, 1), true);
  assert.equal(bind(1, 2), false);
  const member = db.select().from(members).get()!;
  const used = () => memberProfile(db, member).codes[0]?.used;
  assert.equal(used(), 0);
  const base = {
    db,
    projectId: 1,
    siteId: 1,
    assetId: 1,
    normalizedCode: 'TEST1',
    codePepper: 'pepper',
    ticketSecret: 'secret',
  };
  assert.equal(redeemCode(base).kind, 'error');
  assert.equal(redeemCode({ ...base, memberId: 2, boundCodeId: 1 }).kind, 'error');
  assert.equal(redeemCode({ ...base, memberId: 1, boundCodeId: 2 }).kind, 'error');
  const input = {
    ...base,
    normalizedCode: '',
    memberId: 1,
    boundCodeId: 1,
    requestKey: '01234567890123456789',
  };
  assert.equal(redeemCode(input).kind, 'ok');
  assert.deepEqual(redeemCode(input), redeemCode(input));
  assert.equal(used(), 1);
});

test('只通知订阅后的最新稳定版，失败退避，成功去重，退订链接仅限本站并在重新订阅后失效', async () => {
  const db = fixture();
  const now = Date.now();
  const release = (tag: string, age: number, pre = false) =>
    db
      .insert(releases)
      .values({
        project_id: 1,
        tag,
        published_at: new Date(now - age * 1000),
        prerelease: pre,
      })
      .run();
  db.insert(members).values({ site_id: 1, email }).run();
  subscribeMember(db, 1);
  const row = () => db.select().from(members).get()!;
  const key = row().unsubscribe_key!;
  db.update(members)
    .set({ subscribed_at: new Date(now - 60000) })
    .run();
  db.insert(settings)
    .values([
      { key: K.MEMBER_MAIL, value: 'true' },
      { key: K.ALERT_EMAIL_FROM, value: 'mail@app.test' },
      { key: K.ALERT_EMAIL_SMTP_HOST, value: 'test' },
    ])
    .run();
  const sent: string[] = [];
  const tick = () =>
    deliverUpdates(db, async (_cfg, to, _subject, body) => {
      assert.equal(to, email);
      sent.push(body);
    });
  release('old', 80);
  release('beta', 10, true);
  await tick();
  assert.equal(sent.length, 0);
  release('v1', 40);
  release('v2', 30);
  assert.equal(
    (
      await deliverUpdates(db, async () => {
        throw new Error();
      })
    ).failed,
    1,
  );
  await tick();
  assert.equal(sent.length, 0);
  db.update(members).set({ retry_at: null }).where(eq(members.id, 1)).run();
  await Promise.all([tick(), tick()]);
  assert.equal(sent.length, 1);
  assert.ok(sent[0]?.includes('https://app.test/releases/v2'));
  assert.ok(sent[0]?.includes('#unsubscribe=' + key));
  assert.ok(!sent[0]?.includes('/d/'));
  unsubscribeMember(db, 2, key);
  assert.ok(row().subscribed_at);
  unsubscribeMember(db, 1, key);
  release('v3', 15);
  await tick();
  assert.equal(sent.length, 1);
  subscribeMember(db, 1);
  unsubscribeMember(db, 1, key);
  assert.ok(row().subscribed_at);
});
