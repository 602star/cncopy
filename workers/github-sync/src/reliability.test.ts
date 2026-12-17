import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  createConnection,
  createDb,
  eq,
  migrationsFolder,
  projects,
  syncJobs,
  releases,
  publicationRules,
  publishScheduled,
  searchReleasesByFts,
  listJobHeartbeats,
} from '@cncopy/db';
import { enqueue, runJob, scanAndDrain } from './queue';
import { syncProject } from './sync';
import { listReleases } from './github';

function fixture(t: TestContext, legacy = false) {
  const pool = createConnection(':memory:');
  t.after(() => pool.close());
  for (const file of readdirSync(migrationsFolder())
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    if (legacy && file.startsWith('0035')) break;
    pool.exec(readFileSync(path.join(migrationsFolder(), file), 'utf8'));
  }
  const db = createDb(pool);
  const project = db
    .insert(projects)
    .values({ key: 'alpha', name: 'Alpha', github_owner: 'example', github_repo: 'alpha' })
    .returning()
    .get();
  return { pool, db, project };
}
function release(id: number, assetIds: number[]) {
  return {
    id,
    name: 'Alpha',
    tag_name: 'v' + id,
    body: 'body',
    prerelease: false,
    draft: false,
    published_at: '2026-01-01T00:00:00Z',
    assets: assetIds.map((a) => ({
      id: a,
      name: 'win-x64.exe',
      size: 100,
      content_type: 'application/octet-stream',
      digest: null,
      browser_download_url:
        'https://github.com/example/alpha/releases/download/v' + id + '/win-x64.exe',
    })),
  };
}
test('升级回填外部内容索引，重复任务收敛为一条，历史版本可修改', (t) => {
  const { pool } = fixture(t, true);
  pool.exec(`INSERT INTO releases(project_id,tag,name,created_at,updated_at) VALUES(1,'v1','Alpha',1,1);
 CREATE VIRTUAL TABLE releases_fts USING fts5(project_id UNINDEXED,tag,name,body,content='releases',content_rowid='id',tokenize='trigram');
 INSERT INTO sync_jobs(project_id,created_at) VALUES(1,1),(1,2);`);
  assert.equal(searchReleasesByFts(pool, 1, 'Alpha', 10)?.length, 0);
  pool.exec(readFileSync(path.join(migrationsFolder(), '0035_reliable_sync.sql'), 'utf8'));
  assert.equal(searchReleasesByFts(pool, 1, 'Alpha', 10)?.length, 1);
  pool.exec(
    "UPDATE releases SET name='Bravo'; INSERT INTO releases_fts(releases_fts,rank) VALUES('integrity-check',1)",
  );
  assert.equal(searchReleasesByFts(pool, 1, 'Bravo', 10)?.length, 1);
  assert.deepEqual(pool.prepare("select count(*) n from sync_jobs where status='pending'").get(), {
    n: 1,
  });
});
test('自动和手动领取互斥，遗留任务可重试，同凭据触发限流后等待', async (t) => {
  const { db, pool } = fixture(t);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json([release(1, [1])], { headers: { etag: 'test' } });
  });
  const id = enqueue(db, 1, 'manual');
  await Promise.all([runJob(db, id), runJob(db, id), scanAndDrain(db)]);
  assert.equal(calls, 1);
  assert.equal((await listJobHeartbeats(db))[0]?.display_status, 'healthy');
  const next = enqueue(db, 1, 'manual');
  pool.prepare("update sync_jobs set status='running',lease_until=1 where id=?").run(next);
  await scanAndDrain(db);
  assert.equal(calls, 2);
  assert.deepEqual(
    db
      .select()
      .from(syncJobs)
      .all()
      .map((j) => j.status),
    ['ok', 'error', 'ok'],
  );
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response(null, { status: 429, headers: { 'retry-after': '300' } });
  });
  pool.exec(
    "update projects set next_sync_at=null; insert into projects(key,name,github_owner,github_repo,created_at,updated_at) values('b','b','o','b',1,1)",
  );
  await scanAndDrain(db);
  assert.equal(calls, 3);
  assert.equal(db.select().from(syncJobs).where(eq(syncJobs.status, 'pending')).all().length, 1);
});
test('空包、缺必需平台、同名换包、撤回及写失败不会公开错误文件', async (t) => {
  const { db, pool, project } = fixture(t);
  let data = [release(1, [])];
  t.mock.method(globalThis, 'fetch', async () => Response.json(data));
  const sync = async () => (await syncProject(db, project)).kind;
  const status = () => db.select().from(releases).get()?.status;
  assert.equal(await sync(), 'ok');
  assert.equal(status(), 'DRAFT');
  db.insert(publicationRules)
    .values({ project_id: 1, mode: 'auto', platforms: ['linux'] })
    .run();
  data = [release(1, [11])];
  await sync();
  assert.equal(status(), 'DRAFT');
  db.update(publicationRules)
    .set({ platforms: ['windows'] })
    .run();
  await sync();
  assert.equal(status(), 'ACTIVE');
  data = [release(1, [12])];
  await sync();
  assert.deepEqual(
    pool.prepare('select github_asset_id from release_assets where withdrawn=0').all(),
    [{ github_asset_id: 12 }],
  );
  assert.deepEqual(
    pool.prepare("select count(*) n from asset_distributions where status='READY'").get(),
    { n: 1 },
  );
  pool.exec(
    "create trigger fail_asset before insert on release_assets begin select raise(abort,'test'); end",
  );
  data.unshift(release(2, [21]));
  assert.equal(await sync(), 'error');
  assert.equal(db.select().from(releases).all().length, 1);
  data = [release(1, [])];
  await sync();
  assert.equal(status(), 'DRAFT');
  db.update(releases)
    .set({ scheduled_at: new Date(0), awaiting_assets: false })
    .run();
  assert.equal(publishScheduled(db), 0);
});
test('分页截断不按完整响应处理', async () => {
  let calls = 0;
  await assert.rejects(
    listReleases({
      owner: 'o',
      repo: 'p',
      fetchFn: async () => {
        calls++;
        return Response.json([], {
          headers: {
            link:
              '<https://api.github.com/repos/o/p/releases?page=' + (calls + 1) + '>; rel="next"',
          },
        });
      },
    }),
    /pagination incomplete/,
  );
  assert.equal(calls, 50);
});
test('500 个到期项目无人点击即可完成，第二轮不会重复同步', async (t) => {
  const { pool, db } = fixture(t);
  pool.exec(`WITH RECURSIVE seq(n) AS (VALUES(2) UNION ALL SELECT n+1 FROM seq WHERE n<500)
 INSERT INTO projects(key,name,github_owner,github_repo,created_at,updated_at) SELECT 'p'||n,'app','example','p'||n,1,1 FROM seq`);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json([release(1, [1])]);
  });
  await scanAndDrain(db);
  await scanAndDrain(db);
  assert.equal(calls, 500);
  assert.deepEqual(pool.prepare("select count(*) n from sync_jobs where status='ok'").get(), {
    n: 500,
  });
  assert.deepEqual(pool.prepare("select count(*) n from releases where status='ACTIVE'").get(), {
    n: 500,
  });
});

test('发布前不通知网盘和 IndexNow，429 留队，成功后不重复提交', async (t) => {
  const { db, pool, project } = fixture(t);
  const { drainIndexSubmissions } = await import('@cncopy/seo-submit');
  pool.exec(
    "insert into sites(project_id,domain,status,theme_json,seo_json,analytics_json,created_at,updated_at) values(1,'alpha.test','ACTIVE','{}','{}','{}',1,1)",
  );
  const queue = () => pool.prepare('select attempts from index_submissions').all();
  const pan = () => pool.prepare("select status from asset_distributions where type='PAN'").all();
  let data = [release(1, [])];
  t.mock.method(globalThis, 'fetch', async () => Response.json(data));
  await syncProject(db, project);
  assert.deepEqual(queue(), []);
  assert.deepEqual(pan(), []);
  data = [release(1, [1])];
  await syncProject(db, project);
  assert.deepEqual(queue(), [{ attempts: 0 }]);
  assert.deepEqual(pan(), [{ status: 'PENDING' }]);
  let calls = 0;
  const drain = () =>
    drainIndexSubmissions(db, {
      indexNowKey: 'test',
      fetchImpl: async () => new Response(null, { status: ++calls === 1 ? 429 : 200 }),
    });
  await drain();
  await drain();
  assert.equal(calls, 1);
  assert.deepEqual(queue(), [{ attempts: 1 }]);
  pool.exec('update index_submissions set next_at=0');
  await Promise.all([drain(), drain()]);
  assert.deepEqual(queue(), []);
  assert.equal(calls, 2);
});

test('疑似撤回时绕过首页缓存，意外 304 不推进撤回', async (t) => {
  const { db, project } = fixture(t);
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options: RequestInit) => {
    count++;
    if (count >= 3) assert.equal(new Headers(options.headers).has('if-none-match'), false);
    if (count === 3) return new Response(null, { status: 304 });
    return Response.json(count === 1 ? [release(1, [1])] : [], { headers: { etag: 'test' } });
  });
  const sync = async () =>
    syncProject(db, db.select().from(projects).where(eq(projects.id, project.id)).get()!);
  await sync();
  await sync();
  const state = () => db.select().from(releases).get()?.status;
  assert.equal(state(), 'SUSPECTED_REMOVED');
  assert.equal((await sync()).kind, 'error');
  assert.equal(state(), 'SUSPECTED_REMOVED');
  await sync();
  assert.equal(state(), 'REMOVED');
});
