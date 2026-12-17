import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createConnection,
  createDb,
  migrationsFolder,
  eq,
  sql,
  projects,
  releases,
  contentState,
  saveContentDraft,
  publishContentDraft,
  sites,
  importRows,
} from '@cncopy/db';
import { emptyContent, serializeSiteContent } from '@cncopy/site-bundle';
import { syncProject } from '@cncopy/github-sync';
import { preview, confirmBatch, drainIntake } from './intake';
import { rollout, refreshWork, workRelease } from './fleet';
import { readAlertCenter, resolveReleaseAlert, updateAlerts } from '@cncopy/services';
import { panCounts } from './pan-directory';
function setup(t: TestContext) {
  const pool = createConnection(':memory:');
  t.after(() => pool.close());
  for (const f of readdirSync(migrationsFolder())
    .filter((f) => f.endsWith('.sql'))
    .sort())
    pool.exec(readFileSync(join(migrationsFolder(), f), 'utf8'));
  return { pool, db: createDb(pool) };
}
const input = (i: number) => ({
  key: 'fleet-' + i,
  repo: 'example/fleet-' + i,
  domain: 'fleet-' + i + '.test',
  name: 'Test ' + i,
  authorization: '测试授权',
  group: '演练',
  mode: 'auto',
  providers: ['QUARK'],
  listed: true,
});
test('500 行独立接入，冲突 5 行，重启后续跑，仅重试 5 行，重复导入不新增草稿', (t) => {
  const { db, pool } = setup(t);
  const inputs = Array.from({ length: 500 }, (_, i) => input(i));
  for (let i = 495; i < 500; i++) inputs[i]!.domain = inputs[i - 495]!.domain;
  const batch = preview(db, inputs);
  const n = (table: string) =>
    pool
      .prepare('select count(*) from ' + table)
      .pluck()
      .get();
  assert.equal(n('projects'), 0);
  assert.equal(confirmBatch(db, batch), 495);
  assert.equal(drainIntake(db), 20);
  const restarted = createDb(pool);
  while (drainIntake(restarted)) continue;
  assert.equal(n('projects'), 495);
  for (let i = 495; i < 500; i++) inputs[i] = input(i);
  preview(db, inputs, batch);
  assert.equal(confirmBatch(db, batch), 5);
  drainIntake(db);
  for (const table of [
    'projects',
    'sites',
    'site_hosts',
    'site_rules',
    'project_policy',
    'publication_rules',
    'directory_sites',
    'site_contents',
    'sync_jobs',
  ])
    assert.equal(n(table), 500, table);
  assert.equal(n("sites where status='DRAFT'"), 500);
  const again = preview(db, inputs);
  assert.equal(confirmBatch(db, again), 500);
  while (drainIntake(db)) continue;
  assert.equal(n("import_rows where state='skipped'"), 500);
  assert.equal(n('site_content_revisions'), 1000);
  assert.equal(n('sync_jobs'), 500);
  assert.equal(refreshWork(db), 1000);
  pool.exec(
    "update work_items set owner='A' where project_id=1;update projects set sync_status='ok',last_sync_at=unixepoch(),next_sync_at=unixepoch()+1000 where id=1",
  );
  assert.equal(refreshWork(db), 999);
  assert.equal(n("work_items where resolved is not null and owner='A'"), 1);
});
test('预览变化和行内失败都不会覆盖人工修改或留下半个项目', (t) => {
  const { db, pool } = setup(t);
  const batch = preview(db, [input(1), input(2), input(3)]);
  pool.exec(
    "create trigger test_fail before insert on site_rules when new.site_id=2 begin select raise(abort,'rollback'); end;",
  );
  confirmBatch(db, batch);
  drainIntake(db);
  assert.equal(db.select().from(projects).all().length, 1);
  const next = preview(db, [{ ...input(1), name: 'new' }]);
  db.update(projects).set({ name: '人工' }).run();
  confirmBatch(db, next);
  drainIntake(db);
  assert.equal(db.select().from(projects).get()!.name, '人工');
  assert.equal(
    db.select().from(importRows).where(eq(importRows.batch, next)).get()?.state,
    'failed',
  );
});
test('首同步与历史分批、指定网盘、启用失败暂停及逐站回退', async (t) => {
  const { db, pool } = setup(t);
  const batch = preview(db, [input(1), input(2)]);
  confirmBatch(db, batch);
  drainIntake(db);
  const p = db.select().from(projects).get()!;
  const data = Array.from({ length: 25 }, (_, i) => ({
    id: i + 1,
    tag_name: 'v' + i,
    name: 'Test',
    prerelease: false,
    draft: false,
    body: '',
    published_at: new Date(1700000000000 + i * 10000).toISOString(),
    assets: [
      {
        id: i + 1,
        name: 'test.exe',
        size: 100,
        content_type: null,
        digest: null,
        browser_download_url:
          'https://github.com/example/fleet-1/releases/download/v' + i + '/test.exe',
      },
    ],
  }));
  t.mock.method(globalThis, 'fetch', async () => Response.json(data));
  const sync = async () => assert.equal((await syncProject(db, p)).kind, 'ok');
  await sync();
  assert.equal(db.select().from(releases).get()?.tag, 'v24');
  await sync();
  assert.equal(db.select().from(releases).all().length, 21);
  await sync();
  assert.equal(db.select().from(releases).all().length, 25);
  assert.deepEqual(
    pool.prepare("select provider from asset_distributions where type='PAN'").all(),
    [{ provider: 'QUARK' }],
  );
  assert.deepEqual(panCounts(db), { pending: 1, outdated: 0 });
  const change = preview(db, [{ ...input(1), providers: ['BAIDU', 'UC'] }]);
  confirmBatch(db, change);
  drainIntake(db);
  assert.deepEqual(pool.prepare('select project_id from pan_summary').all(), [{ project_id: 2 }]);
  assert.equal(panCounts(db).pending, 2);
  pool.exec('update site_rules set pan=0 where site_id=1');
  assert.equal(panCounts(db).pending, 0);
  pool.exec('update site_rules set pan=1 where site_id=1');
  assert.equal(panCounts(db).pending, 2);
  await assert.rejects(rollout(db, batch, 1, 'launch'), /中文内容/);
  const c = structuredClone(emptyContent);
  c.home.heroTitle = 'Test';
  c.download.intro = '下载说明';
  c.install.steps = [{ title: '安装', body: '执行安装程序' }];
  c.faq = [{ q: '平台', a: 'Windows' }];
  c.articles = [
    {
      slug: 'start',
      title: '开始',
      description: '操作',
      body: '说明',
      keywords: [],
      publishedAt: '2026-01-01',
    },
  ];
  const state = saveContentDraft(db, 1, serializeSiteContent(c), contentState(db, 1)!.version);
  publishContentDraft(db, 1, state.draft_revision_id!, state.version);
  await assert.rejects(
    rollout(db, batch, 1, 'launch', async () => new Response(null, { status: 503 })),
    /探测失败/,
  );
  await assert.rejects(rollout(db, batch, 2, 'launch'), /上批/);
  await rollout(
    db,
    batch,
    1,
    'verify',
    async () => new Response('download user-agent: * <urlset>'),
  );
  await rollout(db, batch, 1, 'rollback');
  assert.equal(db.select().from(sites).where(eq(sites.id, 1)).get()?.status, 'DRAFT');
});

test('同项目多站只记一次缺包，公开版和草稿分别定位，单项目复查不影响其他项目', (t) => {
  const { db, pool } = setup(t);
  db.insert(projects)
    .values([1, 2].map((id) => ({ id, key: 'p' + id, name: 'P' + id })))
    .run();
  for (const id of [1, 2, 3]) {
    db.insert(sites)
      .values({ id, project_id: id === 3 ? 2 : 1, domain: id + '.test', status: 'ACTIVE' })
      .run();
  }
  db.insert(releases)
    .values([
      { id: 1, project_id: 1, tag: 'public', status: 'ACTIVE' },
      { id: 2, project_id: 1, tag: 'new', status: 'DRAFT', awaiting_assets: true },
      { id: 3, project_id: 2, tag: 'other', status: 'DRAFT', awaiting_assets: true },
    ])
    .run();
  const list = () =>
    db.all(sql`select w.kind, ${workRelease} id from work_items w
    where resolved is null and kind in ('files','missing','download') order by id`);
  refreshWork(db);
  assert.deepEqual(list(), [
    { kind: 'missing', id: 1 },
    { kind: 'files', id: 2 },
    { kind: 'files', id: 3 },
  ]);
  pool.exec("update releases set status='ARCHIVED' where id=2");
  refreshWork(db, 1);
  assert.deepEqual(list(), [
    { kind: 'missing', id: 1 },
    { kind: 'files', id: 3 },
  ]);
});

test('补包后只恢复该项目的下载告警，保留其他项目和同项目的其他告警', async (t) => {
  const { db } = setup(t);
  await updateAlerts(
    db,
    'platform',
    ['release:1', 'release:2', 'sync:1'].map((key) => ({
      key,
      summary: key,
      message: key,
      severity: 'warning',
    })),
  );
  await resolveReleaseAlert(db, 1);
  const states = Object.fromEntries(
    readAlertCenter(db).alerts.map((a) => [a.fingerprint, a.status]),
  );
  assert.deepEqual(states, {
    'platform:release:1': 'resolved',
    'platform:release:2': 'firing',
    'platform:sync:1': 'firing',
  });
});
