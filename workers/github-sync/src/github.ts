import type { IncomingRelease } from './plan';

/**
 * GitHub Releases 元数据客户端(条件请求 + 分页)。
 * 只读取 release JSON(含 assets 元数据),绝不下载 asset 二进制。
 */

export class RateLimited extends Error {
  constructor(public until: number) {
    super('GitHub API rate limited until ' + new Date(until).toISOString());
  }
}

export type GitHubListOutcome =
  | { kind: 'ok'; releases: IncomingRelease[]; etag: string | null; lastModified: string | null }
  | { kind: 'not_modified' };

export interface ListReleasesOptions {
  owner: string;
  repo: string;
  token?: string | null;
  etag?: string | null;
  lastModified?: string | null;
  fetchFn?: typeof fetch;
  perPage?: number;
}

interface GhAsset {
  id: number;
  name: string;
  size: number;
  content_type: string | null;
  digest: string | null;
  browser_download_url: string;
}

interface GhRelease {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
  assets: GhAsset[];
}

function nextLink(link: string | null): string | null {
  if (!link) return null;
  for (const part of link.split(',')) {
    const [urlPart, relPart] = part.split(';');
    if (relPart?.includes('rel="next"')) {
      const trimmed = urlPart?.trim() ?? '';
      if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
        return trimmed.slice(1, -1);
      }
      throw new Error('Malformed GitHub pagination link');
    }
  }
  return null;
}

export async function listReleases(opts: ListReleasesOptions): Promise<GitHubListOutcome> {
  const fetchImpl = opts.fetchFn ?? fetch;
  const perPage = opts.perPage ?? 100;

  const releases: IncomingRelease[] = [];
  let etag: string | null = null;
  let lastModified: string | null = null;
  let sawNotModified = false;

  let url: string | null =
    `https://api.github.com/repos/${opts.owner}/${opts.repo}/releases?per_page=${perPage}&page=1`;
  let firstRequest = true;

  const MAX_PAGES = 50;
  let pageCount = 0;

  while (url && pageCount < MAX_PAGES) {
    pageCount++;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'cncopy-github-sync',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    // 条件请求仅针对首页(后续分页无条件)。
    if (firstRequest) {
      if (opts.etag) headers['If-None-Match'] = opts.etag;
      if (opts.lastModified) headers['If-Modified-Since'] = opts.lastModified;
    }

    const target = new URL(url);
    if (
      target.origin !== 'https://api.github.com' ||
      target.username ||
      target.password ||
      !target.pathname.endsWith('/releases')
    )
      throw new Error('Unexpected GitHub pagination URL');
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(30_000) });

    // 仅保留首页响应的 ETag / Last-Modified（条件请求只发给 page=1，不能被后续分页覆盖）
    if (firstRequest) {
      etag = res.headers.get('etag');
      lastModified = res.headers.get('last-modified');
    }

    if (res.status === 304) {
      if (!firstRequest || (!opts.etag && !opts.lastModified))
        throw new Error('Incomplete GitHub response (304)');
      sawNotModified = true;
      break;
    }
    if (res.status === 404) {
      throw new Error(`GitHub releases not found (404): ${opts.owner}/${opts.repo}`);
    }
    if (
      res.status === 429 ||
      (res.status === 403 &&
        (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')))
    ) {
      const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
      const retry = Number(res.headers.get('retry-after')) * 1000;
      throw new RateLimited(
        Math.max(
          Date.now() + 60000,
          Number.isFinite(reset) ? reset : 0,
          Number.isFinite(retry) ? Date.now() + retry : 0,
        ),
      );
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GitHub API error ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = (await res.json()) as GhRelease[];
    for (const r of data) {
      releases.push({
        github_release_id: r.id,
        tag: r.tag_name,
        name: r.name,
        body: r.body,
        published_at: r.published_at ? new Date(r.published_at) : null,
        draft: r.draft,
        prerelease: r.prerelease,
        assets: r.assets.map((a) => ({
          github_asset_id: a.id,
          name: a.name,
          size: a.size,
          content_type: a.content_type,
          digest: a.digest,
          browser_download_url: a.browser_download_url,
        })),
      });
    }

    url = nextLink(res.headers.get('link'));
    firstRequest = false;
  }

  if (url && !sawNotModified) throw new Error('GitHub pagination incomplete: 50 page limit');
  if (sawNotModified && releases.length === 0) {
    return { kind: 'not_modified' };
  }
  return { kind: 'ok', releases, etag, lastModified };
}
