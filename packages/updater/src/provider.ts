import { createWriteStream, existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import path from 'node:path';
import type { ReleaseMetadata, UpdateProvider } from './types';
import { normalizeVersion } from './crypto';

const DEFAULT_TRUSTED_HOSTS = [
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
];

const DEFAULT_MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024; // 512 MiB
const MAX_REDIRECTS = 5;

/**
 * 读取只读 Release Token：优先从宿主机挂载的 Secret 文件读取（如 /run/secrets/release_read_token），
 * 仅作开发回退时读环境变量。永远不要打印或返回给前端。
 */
export function readReleaseToken(): string | null {
  const tokenFile = (process.env.RELEASE_TOKEN_FILE ?? '').trim();
  if (tokenFile && existsSync(tokenFile)) {
    const raw = readFileSync(tokenFile, 'utf8').trim();
    if (raw) return raw;
  }
  const envToken = (process.env.RELEASE_READ_TOKEN ?? '').trim();
  return envToken || null;
}

export function trustedReleaseHosts(): string[] {
  const custom = (process.env.UPDATE_TRUSTED_HOSTS ?? '').trim();
  if (!custom) return DEFAULT_TRUSTED_HOSTS;
  return custom
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * 防范 SSRF：仅允许 HTTPS 且 Host 命中白名单的下载地址。
 */
export function assertTrustedUrl(rawUrl: string, allowlist: string[] = trustedReleaseHosts()): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid update URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Update URL must use HTTPS: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  const allowed = allowlist.some((entry) => host === entry || host.endsWith(`.${entry}`));
  if (!allowed) {
    throw new Error(`Untrusted update host: ${host}`);
  }
  return parsed;
}

interface GitHubReleaseApiItem {
  tag_name: string;
  name?: string | null;
  body?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  assets?: Array<{
    name: string;
    size: number;
    url: string;
    browser_download_url: string;
  }>;
}

function mapGitHubRelease(item: GitHubReleaseApiItem): ReleaseMetadata {
  return {
    version: normalizeVersion(item.tag_name),
    tag: item.tag_name,
    name: item.name || item.tag_name,
    notes: item.body || '',
    publishedAt: item.published_at || '',
    prerelease: Boolean(item.prerelease),
    assets: (item.assets ?? []).map((a) => ({
      name: a.name,
      size: a.size,
      // 私有仓库必须走 API asset URL + Accept: application/octet-stream，不能直接用 browser_download_url
      downloadUrl: a.url,
    })),
  };
}

export interface GitHubProviderOptions {
  owner: string;
  repo: string;
  token?: string | null;
  apiBaseUrl?: string;
  trustedHosts?: string[];
}

export class GitHubReleaseProvider implements UpdateProvider {
  private readonly owner: string;
  private readonly repo: string;
  private readonly token: string | null;
  private readonly apiBaseUrl: string;
  private readonly trustedHosts: string[];

  constructor(options: GitHubProviderOptions) {
    this.owner = options.owner;
    this.repo = options.repo;
    this.token = options.token ?? readReleaseToken();
    this.apiBaseUrl = (options.apiBaseUrl ?? 'https://api.github.com').replace(/\/+$/, '');
    this.trustedHosts = options.trustedHosts ?? trustedReleaseHosts();
  }

  private apiHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'cncopy-updater/1.0',
      ...extra,
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    return headers;
  }

  private async fetchJson<T>(url: string): Promise<T | null> {
    assertTrustedUrl(url, this.trustedHosts);
    const res = await fetch(url, {
      headers: this.apiHeaders(),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) {
      throw new Error(`GitHub Release API authentication failed (HTTP ${res.status})`);
    }
    if (!res.ok) {
      throw new Error(`GitHub Release API request failed (HTTP ${res.status})`);
    }
    return (await res.json()) as T;
  }

  async getLatestRelease(channel: string): Promise<ReleaseMetadata | null> {
    if (channel === 'stable') {
      const latest = await this.fetchJson<GitHubReleaseApiItem>(
        `${this.apiBaseUrl}/repos/${this.owner}/${this.repo}/releases/latest`,
      );
      if (latest && !latest.draft) return mapGitHubRelease(latest);
    }
    const list = await this.fetchJson<GitHubReleaseApiItem[]>(
      `${this.apiBaseUrl}/repos/${this.owner}/${this.repo}/releases?per_page=20`,
    );
    if (!list?.length) return null;
    const match = list.find((r) => !r.draft && (channel !== 'stable' || !r.prerelease));
    return match ? mapGitHubRelease(match) : null;
  }

  async getRelease(version: string): Promise<ReleaseMetadata | null> {
    const clean = normalizeVersion(version);
    for (const tag of [`v${clean}`, clean]) {
      const item = await this.fetchJson<GitHubReleaseApiItem>(
        `${this.apiBaseUrl}/repos/${this.owner}/${this.repo}/releases/tags/${encodeURIComponent(tag)}`,
      );
      if (item && !item.draft) return mapGitHubRelease(item);
    }
    return null;
  }

  async downloadAsset(
    downloadUrl: string,
    destination: string,
    options?: { maxBytes?: number },
  ): Promise<void> {
    const maxBytes = options?.maxBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES;
    let currentUrl = downloadUrl;
    let sendAuth = true;

    let response: Response | null = null;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      const parsed = assertTrustedUrl(currentUrl, this.trustedHosts);
      const headers: Record<string, string> = {
        Accept: 'application/octet-stream',
        'User-Agent': 'cncopy-updater/1.0',
      };
      // 仅对 API 源站携带 Authorization，302 跳转到 S3/CDN 签名 URL 时不得泄露 Token
      if (sendAuth && this.token && parsed.origin === new URL(this.apiBaseUrl).origin) {
        headers.Authorization = `Bearer ${this.token}`;
      }

      const res = await fetch(currentUrl, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(300_000),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) throw new Error('Redirect response missing Location header');
        currentUrl = new URL(location, currentUrl).toString();
        sendAuth = false;
        continue;
      }

      if (!res.ok) {
        throw new Error(`Asset download failed (HTTP ${res.status})`);
      }
      response = res;
      break;
    }

    if (!response || !response.body) {
      throw new Error('Asset download failed: too many redirects or empty body');
    }

    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (contentLength > maxBytes) {
      throw new Error(`Asset exceeds maximum allowed size (${contentLength} > ${maxBytes})`);
    }

    mkdirSync(path.dirname(destination), { recursive: true });
    let downloaded = 0;
    const nodeReadable = Readable.fromWeb(response.body as never);
    nodeReadable.on('data', (chunk: Buffer) => {
      downloaded += chunk.length;
      if (downloaded > maxBytes) {
        nodeReadable.destroy(new Error(`Asset download exceeded limit (${maxBytes} bytes)`));
      }
    });

    try {
      await pipeline(nodeReadable, createWriteStream(destination));
    } catch (err) {
      try {
        unlinkSync(destination);
      } catch {
        // ignore cleanup errors
      }
      throw err;
    }
  }
}
