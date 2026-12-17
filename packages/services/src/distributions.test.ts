import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  createConnection,
  createDb,
  migrationsFolder,
  projects,
  releases,
  releaseAssets,
  panUploads,
  assetDistributions as dist,
  eq,
} from '@cncopy/db';
import { downloadAlternatives, findGithubRedirectUrl, findPanRedirect } from './distributions';
import { checkPanLinks } from './pan-health';

const original = 'https://pan.baidu.com/s/one';
const backup = 'https://pan.quark.cn/s/two';
const github = 'https://github.com/example/app/releases/download/v1/app.exe';
const now = new Date('2026-12-14T00:00:00Z');
const requestWith =
  (status: number, body = 'ok'): typeof fetch =>
  async () =>
    new Response(body, { status });

function fixture(t: TestContext) {
  const pool = createConnection(':memory:');
  t.after(() => pool.close());
  for (const f of readdirSync(migrationsFolder())
    .filter((f) => f.endsWith('.sql'))
    .sort())
    pool.exec(readFileSync(path.join(migrationsFolder(), f), 'utf8'));
  const db = createDb(pool);
  db.insert(projects)
    .values([1, 2].map((id) => ({ id, key: 'p' + id, name: 'project' + id })))
    .run();
  db.insert(releases).values({ id: 1, project_id: 1, tag: 'v1' }).run();
  db.insert(releaseAssets)
    .values({
      id: 1,
      project_id: 1,
      release_id: 1,
      name: 'app.exe',
      size: 100,
      browser_download_url: github,
    })
    .run();
  db.insert(dist)
    .values([
      { id: 1, type: 'PAN', provider: 'BAIDU', project_id: 1, status: 'READY', url: original },
      {
        id: 2,
        type: 'PAN',
        provider: 'QUARK',
        project_id: 1,
        status: 'READY',
        url: backup,
        sort_order: 5,
      },
      {
        id: 3,
        type: 'PAN',
        provider: 'QUARK',
        project_id: 2,
        status: 'READY',
        url: 'https://pan.quark.cn/s/other',
      },
    ])
    .run();
  const get = (id: number) => db.select().from(dist).where(eq(dist.id, id)).get()!;
  const set = (id: number, values: Partial<typeof dist.$inferInsert>) =>
    db.update(dist).set(values).where(eq(dist.id, id)).run();
  return { db, get, set };
}

test('scheduled checks hide confirmed failures, keep uncertain links offline and restore after a healthy check', async (t) => {
  const { db, get, set } = fixture(t);
  set(3, { status: 'DISABLED' });
  const calls: string[] = [];
  const result = await checkPanLinks(db, {
    now,
    scheduled: true,
    request: async (url, opts) => {
      calls.push(String(url));
      assert.equal(opts?.redirect, 'manual');
      return String(url) === original
        ? new Response('gone', { status: 410 })
        : new Response('<script>链接已失效</script><!--链接已过期--><h1>文件下载</h1>');
    },
  });
  assert.deepEqual(calls, [original, backup]);
  assert.equal(result.invalidCount, 1);
  assert.equal(get(1).status, 'READY');
  assert.equal(get(1).pan_health, 'dead');
  assert.equal(get(2).pan_health, 'healthy');
  assert.equal((await findPanRedirect(db, 1, 1))?.url, backup);
  assert.equal((await findPanRedirect(db, 1, 1))?.confirmId, 2);
  assert.equal(
    (await checkPanLinks(db, { now, scheduled: true, request: requestWith(200) })).checked,
    0,
  );
  const later = new Date(now.getTime() + 6 * 3600_000);
  const transient = await checkPanLinks(db, {
    now: later,
    scheduled: true,
    request: requestWith(503),
  });
  assert.equal(transient.unknownCount, 2);
  assert.equal(get(1).pan_health, 'dead');
  assert.equal(get(2).pan_health, 'unknown');
  await checkPanLinks(db, {
    now: new Date(later.getTime() + 6 * 3600_000),
    scheduled: true,
    request: requestWith(200),
  });
  assert.equal((await findPanRedirect(db, 1, 1))?.url, original);
  assert.equal(get(3).verified_at, null);
});

test('manual invalidation is explicit, read-only checks do not mutate and stale probes cannot overwrite an edit', async (t) => {
  const { db, get, set } = fixture(t);
  const opts = { ids: [1], request: requestWith(200, '<p>该分享已失效</p>') };
  assert.equal((await checkPanLinks(db, { ...opts, markInvalid: false })).invalidCount, 1);
  assert.equal(get(1).pan_health, null);
  await checkPanLinks(db, { ...opts, markInvalid: true });
  await checkPanLinks(db, { ids: [1], request: requestWith(200) });
  assert.equal(get(1).status, 'INVALID');
  const changed = await checkPanLinks(db, {
    ids: [2],
    request: async () => {
      set(2, { url: 'https://pan.quark.cn/s/new' });
      return new Response(null, { status: 404 });
    },
  });
  assert.equal(changed.results[0]?.applied, false);
  assert.equal(get(2).pan_health, null);
  set(3, { url: 'https://pan.baidu.com.example.test/s/abc' });
  let fetched = false;
  const unknown = await checkPanLinks(db, {
    ids: [3],
    request: async () => {
      fetched = true;
      return new Response('ok');
    },
  });
  assert.equal(unknown.unknownCount, 1);
  assert.equal(fetched, false);
});

test('old links fall back within the project by health and priority, keeping codes and authorization visible', async (t) => {
  const { db, set } = fixture(t);
  set(1, { status: 'INVALID' });
  set(2, { pan_health: 'healthy', access_code: '1234' });
  db.insert(dist)
    .values({
      id: 4,
      project_id: 1,
      provider: 'OTHER',
      type: 'PAN',
      status: 'READY',
      url: 'https://www.alipan.com/s/app',
      sort_order: 1,
    })
    .run();
  assert.equal((await findPanRedirect(db, 1, 1))?.confirmId, 2);
  set(4, { pan_health: 'healthy' });
  assert.equal((await findPanRedirect(db, 1, 1))?.provider, 'OTHER');
  set(4, { status: 'AUTH_REQUIRED' });
  set(2, { status: 'DISABLED' });
  assert.equal((await findPanRedirect(db, 1, 1))?.confirmId, 4);
  assert.equal(await findPanRedirect(db, 1, 2), null);
  assert.equal(await findPanRedirect(db, 1, 3), null);
  set(4, { url: 'javascript:bad' });
  assert.equal(await findPanRedirect(db, 1, 1), null);
});

test('automatic alternatives require public GitHub or a checked public pan and a visible same-project release', async (t) => {
  const { db, set } = fixture(t);
  set(2, { pan_health: 'healthy' });
  const choices = () => downloadAlternatives(db, 1, 1);
  assert.ok((await choices()).filter((c) => c.channel === 'pan').every((c) => !c.automatic));
  db.insert(panUploads)
    .values({ distribution_id: 2, release_id: 1, confirmed_at: new Date() })
    .run();
  assert.deepEqual(
    (await choices()).map((c) => [c.channel, c.id, c.automatic]),
    [
      ['github', 1, true],
      ['pan', 2, true],
      ['pan', 1, false],
    ],
  );
  assert.deepEqual(await downloadAlternatives(db, 2, 1), []);
  assert.equal(await findGithubRedirectUrl(db, 1, 1), github);
  db.insert(panUploads)
    .values({ distribution_id: 1, release_id: 1, confirmed_at: new Date() })
    .run();
  set(1, { status: 'INVALID' });
  const fallback = await findPanRedirect(db, 1, 1);
  assert.equal(fallback?.provider, 'QUARK');
  assert.equal(fallback?.confirmId, null);
  set(2, { access_code: 'abc' });
  assert.equal((await findPanRedirect(db, 1, 1))?.confirmId, 2);
  db.update(projects).set({ github_visibility: 'AUTH_REQUIRED' }).run();
  assert.ok((await choices()).every((c) => !c.automatic));
  db.update(projects).set({ github_visibility: 'DISABLED' }).run();
  assert.equal(await findGithubRedirectUrl(db, 1, 1), null);
  assert.ok((await choices()).every((c) => c.channel === 'pan'));
  db.update(releases).set({ draft: true }).run();
  assert.deepEqual(await choices(), []);
});
