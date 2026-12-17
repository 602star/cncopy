import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from '@cncopy/db';
import {
  assetDistributions,
  createDb,
  createPool,
  projects,
  releaseAssets,
  releases,
  type Db,
} from '@cncopy/db';
import { DistributionType, ReleaseSource } from '@cncopy/shared';

/**
 * 手动上传资产的落库语义（依据手动上传功能设计）。
 * 使用 :memory: SQLite + 与 schema 对齐的最小建表 SQL；覆盖上传落库字段、
 * UPLOAD 分发、删除清理、跨项目隔离、GITHUB/手动资产区分。
 */

type Pool = ReturnType<typeof createPool>;

function createTestDb(): { pool: Pool; db: Db } {
  const pool = createPool(':memory:');
  const db = createDb(pool);
  pool.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      group_name TEXT, tags TEXT NOT NULL DEFAULT '[]',
      github_owner TEXT, github_repo TEXT, official_url TEXT, docs_url TEXT, license_name TEXT,
      authorization_expires_at INTEGER, authorization_note TEXT,
      github_visibility TEXT NOT NULL DEFAULT 'PUBLIC',
      source_auth_mode TEXT NOT NULL DEFAULT 'NONE', status TEXT NOT NULL DEFAULT 'ACTIVE',
      last_sync_at INTEGER, next_sync_at INTEGER, sync_status TEXT,
      consecutive_failures INTEGER NOT NULL DEFAULT 0, last_error TEXT,
      github_etag TEXT, github_last_modified TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
    CREATE TABLE releases (awaiting_assets INTEGER NOT NULL DEFAULT 0,
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id),
      scheduled_at INTEGER,visible_since INTEGER,issue_note TEXT,upstream_missing INTEGER DEFAULT 0,
      github_release_id INTEGER, tag TEXT NOT NULL, name TEXT, body TEXT,
      published_at INTEGER, prerelease INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE', source TEXT NOT NULL DEFAULT 'GITHUB',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(project_id, github_release_id)
    );
    CREATE TABLE release_assets (withdrawn INTEGER NOT NULL DEFAULT 0,
      id INTEGER PRIMARY KEY AUTOINCREMENT, release_id INTEGER NOT NULL REFERENCES releases(id),
      project_id INTEGER NOT NULL REFERENCES projects(id), github_asset_id INTEGER,
      name TEXT NOT NULL, size INTEGER NOT NULL, content_type TEXT, digest TEXT,
      browser_download_url TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(project_id, github_asset_id)
    );
    CREATE TABLE asset_distributions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id INTEGER REFERENCES release_assets(id),
      project_id INTEGER REFERENCES projects(id),
      type TEXT NOT NULL DEFAULT 'GITHUB', provider TEXT NOT NULL DEFAULT 'NONE',
      url TEXT, access_code TEXT, status TEXT NOT NULL DEFAULT 'PENDING',
      sort_order INTEGER NOT NULL DEFAULT 0, operator_note TEXT, pan_health TEXT, verified_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    );
  `);
  return { pool, db };
}

test('手动 release + 上传资产落库字段正确，且 UPLOAD 分发就绪', async () => {
  const { db } = createTestDb();
  const projA = await db.insert(projects).values({ key: 'a', name: 'A' }).returning().get();
  const release = await db
    .insert(releases)
    .values({
      project_id: projA.id,
      github_release_id: null,
      tag: 'v-manual',
      status: 'ACTIVE',
      source: ReleaseSource.MANUAL,
      draft: false,
      prerelease: false,
    })
    .returning()
    .get();

  const asset = await db
    .insert(releaseAssets)
    .values({
      release_id: release.id,
      project_id: projA.id,
      github_asset_id: null,
      name: 'app.zip',
      size: 1234,
      content_type: 'application/zip',
      digest: 'abc123',
      browser_download_url: 'local://1/deadbeef.zip',
    })
    .returning()
    .get();

  await db.insert(assetDistributions).values({
    asset_id: asset.id,
    type: DistributionType.UPLOAD,
    provider: 'NONE',
    url: 'local://1/deadbeef.zip',
    status: 'READY',
    sort_order: 0,
  });

  assert.equal(asset.github_asset_id, null);
  assert.equal(asset.project_id, projA.id);

  const dist = (await db
    .select()
    .from(assetDistributions)
    .where(eq(assetDistributions.asset_id, asset.id))
    .get())!;
  assert.equal(dist.type, 'UPLOAD');
  assert.equal(dist.provider, 'NONE');
  assert.equal(dist.status, 'READY');

  const row = (await db.select().from(releases).where(eq(releases.id, release.id)).get())!;
  assert.equal(row.source, 'MANUAL');
  assert.equal(row.github_release_id, null);
});

test('跨项目隔离：资产 project_id 与所属 release 一致，按 release_id 查询不串项目', async () => {
  const { db } = createTestDb();
  const projA = await db.insert(projects).values({ key: 'a', name: 'A' }).returning().get();
  const projB = await db.insert(projects).values({ key: 'b', name: 'B' }).returning().get();

  const relA = await db
    .insert(releases)
    .values({ project_id: projA.id, github_release_id: null, tag: 'va', status: 'ACTIVE', source: ReleaseSource.MANUAL })
    .returning()
    .get();
  await db
    .insert(releases)
    .values({ project_id: projB.id, github_release_id: null, tag: 'vb', status: 'ACTIVE', source: ReleaseSource.MANUAL })
    .returning()
    .get();

  await db.insert(releaseAssets).values({
    release_id: relA.id,
    project_id: projA.id,
    github_asset_id: null,
    name: 'a.zip',
    size: 1,
    browser_download_url: 'local://1/a.zip',
  });

  const assetsA = await db
    .select({ project_id: releaseAssets.project_id })
    .from(releaseAssets)
    .where(eq(releaseAssets.release_id, relA.id))
    .all();
  assert.equal(assetsA.length, 1);
  assert.equal(assetsA[0]!.project_id, projA.id);
});

test('删除手动资产：清理两表行', async () => {
  const { db } = createTestDb();
  const proj = await db.insert(projects).values({ key: 'a', name: 'A' }).returning().get();
  const release = await db
    .insert(releases)
    .values({ project_id: proj.id, github_release_id: null, tag: 'v1', status: 'ACTIVE', source: ReleaseSource.MANUAL })
    .returning()
    .get();
  const asset = await db
    .insert(releaseAssets)
    .values({
      release_id: release.id,
      project_id: proj.id,
      github_asset_id: null,
      name: 'x.zip',
      size: 1,
      browser_download_url: 'local://1/x.zip',
    })
    .returning()
    .get();
  await db.insert(assetDistributions).values({
    asset_id: asset.id,
    type: DistributionType.UPLOAD,
    provider: 'NONE',
    url: 'local://1/x.zip',
    status: 'READY',
  });

  await db.delete(assetDistributions).where(eq(assetDistributions.asset_id, asset.id));
  await db.delete(releaseAssets).where(eq(releaseAssets.id, asset.id));

  const assets = await db.select().from(releaseAssets).where(eq(releaseAssets.id, asset.id)).all();
  assert.equal(assets.length, 0);
  const dists = await db.select().from(assetDistributions).where(eq(assetDistributions.asset_id, asset.id)).all();
  assert.equal(dists.length, 0);
});

test('GITHUB 资产（github_asset_id 非空）与手动资产可区分', async () => {
  const { db } = createTestDb();
  const proj = await db.insert(projects).values({ key: 'a', name: 'A' }).returning().get();
  const release = await db
    .insert(releases)
    .values({ project_id: proj.id, github_release_id: 9001, tag: 'v2', status: 'ACTIVE', source: ReleaseSource.GITHUB })
    .returning()
    .get();
  const ghAsset = await db
    .insert(releaseAssets)
    .values({
      release_id: release.id,
      project_id: proj.id,
      github_asset_id: 7001,
      name: 'gh.zip',
      size: 1,
      browser_download_url: 'https://github.com/owner/repo/releases/download/v2/gh.zip',
    })
    .returning()
    .get();

  assert.notEqual(ghAsset.github_asset_id, null);
});
