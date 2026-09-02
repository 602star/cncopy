'use client';

import { classifyAsset, isPortableAsset } from '@cncopy/shared/asset-classifier';
import { DistributionType, ProjectVisibility } from '@cncopy/shared/enums';
import type { DistributionSummary } from '@cncopy/services';
import { showToast } from '@cncopy/ui';
import RedeemDownload from './RedeemDownload';

export type AssetRow = {
  id: number;
  name: string;
  size: number;
  content_type: string | null;
  digest: string | null;
  distributions: DistributionSummary[];
};

const PLATFORM_LABEL: Record<string, string> = {
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  android: 'Android',
  other: '其他',
};

const ARCH_LABEL: Record<string, string> = {
  x64: 'x64',
  x86: 'x86',
  arm64: 'ARM64',
  arm32: 'ARM32',
  universal: '通用',
  other: '其他',
};

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

function copyDigest(digest: string): void {
  if (typeof navigator === 'undefined') return;
  navigator.clipboard
    .writeText(digest)
    .then(() => showToast('校验值已复制', 'success'))
    .catch(() => showToast('复制失败', 'error'));
}

export default function AssetList({
  assets,
  githubVisibility,
  downloadOrigin,
}: {
  assets: AssetRow[];
  githubVisibility: ProjectVisibility;
  /** 兑换码下载直链 origin(含协议),本地开发指向本地 gateway。 */
  downloadOrigin: string;
}) {
  if (assets.length === 0) {
    return <p className="text-[var(--color-muted-foreground)]">暂无下载文件。</p>;
  }

  const showOfficial = githubVisibility !== ProjectVisibility.DISABLED;
  const officialLabel =
    githubVisibility === ProjectVisibility.AUTH_REQUIRED ? '官方下载（需授权）' : '官方下载';

  return (
    <ul className="space-y-3">
      {assets.map((asset) => {
        const c = classifyAsset(asset.name);
        // 手动上传资产的 browser_download_url 为 local://，无 GITHUB 分发；隐藏「官方下载」按钮，
        // 避免点击后 404。GitHub 资产必有 GITHUB 分发。
        const hasGithub = asset.distributions.some((d) => d.type === DistributionType.GITHUB);
        return (
          <li
            key={asset.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-4"
          >
            <div className="min-w-0">
              <div className="break-all font-semibold text-[var(--color-foreground)]">
                {asset.name}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[var(--color-muted-foreground)]">
                <span>
                  {isPortableAsset(asset.name)
                    ? '跨平台 / 源码'
                    : `${PLATFORM_LABEL[c.platform] ?? c.platform} · ${ARCH_LABEL[c.arch] ?? c.arch}`}
                  {asset.size > 0 ? ` · ${formatBytes(asset.size)}` : ''}
                </span>
                {isPortableAsset(asset.name) && (
                  <span className="rounded bg-[var(--color-border)] px-1.5 py-0.5 text-xs">
                    跨平台
                  </span>
                )}
              </div>
              {asset.digest ? (
                <div className="mt-1 flex items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
                  <span className="font-mono" title={asset.digest}>
                    SHA-256:{asset.digest.slice(0, 16)}…
                  </span>
                  <button
                    type="button"
                    onClick={() => copyDigest(asset.digest as string)}
                    className="rounded border border-[var(--color-border)] px-1.5 py-0.5 text-[var(--color-foreground)] transition-colors hover:bg-[var(--color-border)]"
                  >
                    复制
                  </button>
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap gap-2">
              {showOfficial && hasGithub ? (
                <a
                  href={`/go/github/${asset.id}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center whitespace-nowrap rounded-md bg-[var(--color-primary)] px-4 py-2 text-sm font-medium text-[var(--color-primary-foreground)] no-underline transition-colors hover:opacity-90"
                >
                  {officialLabel}
                </a>
              ) : null}
              <RedeemDownload assetId={asset.id} downloadOrigin={downloadOrigin} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}