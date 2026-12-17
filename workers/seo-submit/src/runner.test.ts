import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDb, createPool, projects, releases, sites, systemLogs } from '@cncopy/db';
import { ProjectStatus, ReleaseStatus, SiteStatus } from '@cncopy/shared';
import { submitAllActiveSites, submitProjectReleases, type FetchLike } from './runner.js';

function createTestDb() {
  const pool = createPool(':memory:');
  const dir = path.resolve(process.cwd(), '..', '..', 'packages', 'db', 'migrations');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = readFileSync(path.join(dir, file), 'utf8');
    const statements = sql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) pool.exec(stmt);
  }
  return { pool, db: createDb(pool) };
}

async function seedFixture(db: ReturnType<typeof createDb>) {
  const [p1] = await db
    .insert(projects)
    .values({
      key: 'proj-a',
      name: 'Project A',
      github_owner: 'org',
      github_repo: 'repo-a',
      status: ProjectStatus.ACTIVE,
    })
    .returning();

  const [p2] = await db
    .insert(projects)
    .values({
      key: 'proj-b',
      name: 'Project B',
      github_owner: 'org',
      github_repo: 'repo-b',
      status: ProjectStatus.ACTIVE,
    })
    .returning();

  await db.insert(sites).values([
    {
      project_id: p1!.id,
      domain: 'a.example.cn',
      slug: 'site-a',
      name_zh: '站点A',
      status: SiteStatus.ACTIVE,
    },
    {
      project_id: p1!.id,
      domain: 'draft.example.cn',
      slug: 'site-draft',
      name_zh: '草稿站',
      status: SiteStatus.DRAFT,
    },
    {
      project_id: p2!.id,
      domain: 'b.example.cn',
      slug: 'site-b',
      name_zh: '站点B',
      status: SiteStatus.ACTIVE,
    },
  ]);

  await db.insert(releases).values([
    {
      project_id: p1!.id,
      github_release_id: 101,
      tag: 'v1.0.0',
      draft: false,
      prerelease: false,
      status: ReleaseStatus.ACTIVE,
      published_at: new Date('2026-01-01T00:00:00Z'),
    },
    {
      project_id: p1!.id,
      github_release_id: 102,
      tag: 'v2.0.0',
      draft: false,
      prerelease: false,
      status: ReleaseStatus.ACTIVE,
      published_at: new Date('2026-02-01T00:00:00Z'),
    },
    {
      project_id: p1!.id,
      github_release_id: 103,
      tag: 'v3.0.0-draft',
      draft: true,
      prerelease: false,
      status: ReleaseStatus.ACTIVE,
      published_at: new Date('2026-03-01T00:00:00Z'),
    },
    {
      project_id: p2!.id,
      github_release_id: 201,
      tag: 'v0.9.0',
      draft: false,
      prerelease: false,
      status: ReleaseStatus.ACTIVE,
      published_at: new Date('2026-02-10T00:00:00Z'),
    },
  ]);

  return { p1: p1!, p2: p2! };
}

test('submitProjectReleases 未配置 INDEXNOW_KEY 时静默跳过且不发起请求', async () => {
  const { pool, db } = createTestDb();
  try {
    const { p1 } = await seedFixture(db);
    let calls = 0;
    const fetchImpl: FetchLike = async () => {
      calls++;
      return { ok: true, status: 200 };
    };

    const res = await submitProjectReleases(db, p1.id, { indexNowKey: '', fetchImpl });
    assert.equal(res.skipped, true);
    assert.equal(calls, 0);
    const logs = await db.select().from(systemLogs);
    assert.equal(logs.length, 0);
  } finally {
    pool.close();
  }
});

test('submitProjectReleases 仅推送目标项目的 ACTIVE 站点且按 published_at 倒序', async () => {
  const { pool, db } = createTestDb();
  try {
    const { p1 } = await seedFixture(db);
    const requested: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      requested.push(url);
      return { ok: true, status: 200 };
    };

    const res = await submitProjectReleases(db, p1.id, { indexNowKey: 'key-123', fetchImpl });
    assert.equal(res.skipped, false);
    assert.equal(res.sites, 1);
    assert.equal(res.submitted, 2);
    assert.equal(res.errored, 0);
    // 按 published_at 倒序: v2.0.0 在前, v1.0.0 在后; draft 与其他项目不包含
    assert.equal(requested.length, 2);
    assert.ok(requested[0]!.includes('a.example.cn%2Freleases%2Fv2.0.0'));
    assert.ok(requested[1]!.includes('a.example.cn%2Freleases%2Fv1.0.0'));

    const logs = await db.select().from(systemLogs);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.service, 'seo-submit');
    assert.equal(logs[0]!.level, 'info');
  } finally {
    pool.close();
  }
});

test('submitAllActiveSites 429 不计成功、500/异常记录错误且不中断其他站点', async () => {
  const { pool, db } = createTestDb();
  try {
    await seedFixture(db);
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('v2.0.0')) return { ok: false, status: 429 };
      if (url.includes('v1.0.0')) return { ok: false, status: 500 };
      return { ok: true, status: 200 };
    };

    const res = await submitAllActiveSites(db, { indexNowKey: 'key-123', fetchImpl });
    assert.equal(res.skipped, false);
    assert.equal(res.sites, 2);
    // site-a: v2.0.0(429=err) + v1.0.0(500=err); site-b: v0.9.0(200=ok)
    assert.equal(res.submitted, 1);
    assert.equal(res.errored, 1);

    const logs = await db.select().from(systemLogs);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]!.level, 'warn');
  } finally {
    pool.close();
  }
});
