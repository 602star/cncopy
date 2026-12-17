import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncProject } from './sync';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  createConnection,
  createDb,
  migrationsFolder,
  projects,
  publicationRules,
  releases,
  publishScheduled,
  eq,
} from '@cncopy/db';
import { listReleases } from './github';

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('listReleases: 200 parses releases + assets', async () => {
  const calls: string[] = [];
  const fetchFn = (async (url: string) => {
    calls.push(url);
    return jsonResponse(
      200,
      [
        {
          id: 100,
          tag_name: 'v1.0.0',
          name: 'Release 1',
          body: 'changelog',
          published_at: '2026-01-01T00:00:00Z',
          draft: false,
          prerelease: false,
          assets: [
            {
              id: 200,
              name: 'app.exe',
              size: 123,
              content_type: 'application/octet-stream',
              digest: null,
              browser_download_url: 'https://github.com/o/r/releases/download/v1/app.exe',
            },
          ],
        },
      ],
      { etag: '"abc"', 'last-modified': 'Mon, 01 Jan 2026 00:00:00 GMT' },
    );
  }) as typeof fetch;

  const result = await listReleases({ owner: 'o', repo: 'r', fetchFn });
  assert.equal(result.kind, 'ok');
  if (result.kind === 'ok') {
    assert.equal(result.releases.length, 1);
    assert.equal(result.releases[0]?.github_release_id, 100);
    assert.equal(result.releases[0]?.assets[0]?.github_asset_id, 200);
    assert.equal(result.etag, '"abc"');
    assert.ok(result.lastModified);
  }
  assert.equal(calls.length, 1);
});

test('listReleases: 304 → not_modified', async () => {
  const fetchFn = (async () => new Response(null, { status: 304 })) as typeof fetch;
  const result = await listReleases({ owner: 'o', repo: 'r', fetchFn, etag: '"abc"' });
  assert.equal(result.kind, 'not_modified');
});

test('listReleases: 404 → throws', async () => {
  const fetchFn = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;
  await assert.rejects(() => listReleases({ owner: 'o', repo: 'r', fetchFn }), /404/);
});

test('listReleases: only requests metadata endpoint (never asset binaries)', async () => {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    return jsonResponse(200, []);
  }) as typeof fetch;

  await listReleases({ owner: 'o', repo: 'r', fetchFn });
  assert.equal(urls.length, 1);
  assert.match(urls[0] ?? '', /\/releases\?/);
  for (const u of urls) {
    assert.doesNotMatch(u, /releases\/download/);
  }
});

test('重复同步保留归档与待审状态，缺失的上游版本暂停定时发布', async (t) => {
  const pool = createConnection(':memory:');
  t.after(() => pool.close());
  for (const f of readdirSync(migrationsFolder())
    .filter((f) => f.endsWith('.sql'))
    .sort())
    pool.exec(readFileSync(path.join(migrationsFolder(), f), 'utf8'));
  const db = createDb(pool);
  const project = db
    .insert(projects)
    .values({ key: 'app', name: 'app', github_owner: 'example', github_repo: 'example' })
    .returning()
    .get();
  db.insert(publicationRules).values({ project_id: project.id, mode: 'delay', hours: 2 }).run();
  let ids = [1, 2];
  let name = 'first';
  t.mock.method(globalThis, 'fetch', async () =>
    jsonResponse(
      200,
      ids.map((id) => ({
        id,
        name,
        tag_name: 'v' + (id === 3 ? 1 : id),
        draft: false,
        prerelease: false,
        body: '',
        published_at: '2026-01-01T00:00:00Z',
        assets: [
          {
            id: id * 10,
            name: 'app.exe',
            size: 123,
            browser_download_url:
              'https://github.com/example/example/releases/download/v' + id + '/app.exe',
          },
        ],
      })),
    ),
  );
  const run = async () => {
    const result = await syncProject(db, project);
    assert.equal(result.kind, 'ok', JSON.stringify(result));
  };
  const row = (id: number) =>
    db.select().from(releases).where(eq(releases.github_release_id, id)).get()!;
  await run();
  const due = row(2).scheduled_at!;
  assert.equal(row(2).status, 'DRAFT');
  db.update(releases)
    .set({ status: 'ARCHIVED', scheduled_at: null })
    .where(eq(releases.github_release_id, 1))
    .run();
  name = 'updated';
  await run();
  assert.equal(row(1).name, name);
  assert.equal(row(1).status, 'ARCHIVED');
  assert.equal(row(2).status, 'DRAFT');
  ids = [1];
  await run();
  assert.equal(publishScheduled(db, due), 0);
  ids = [1, 2];
  await run();
  assert.equal(publishScheduled(db, new Date(+due - 1000)), 0);
  assert.equal(publishScheduled(db, due), 1);
  assert.equal(publishScheduled(db, due), 0);
  assert.equal(row(2).status, 'ACTIVE');
  assert.equal(row(1).status, 'ARCHIVED');
  ids = [3, 2];
  await run();
  assert.equal(row(3).status, 'ARCHIVED');
});
