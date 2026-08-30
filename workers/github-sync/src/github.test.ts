import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listReleases } from './github';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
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
