'use client';

import { useState } from 'react';
import { classifyAsset, isPortableAsset } from '@cncopy/shared/asset-classifier';
import { DistributionType, ProjectVisibility } from '@cncopy/shared/enums';
import type { DistributionSummary, PublicFreeDirectConfig } from '@cncopy/services';
import { EmptyState, showToast } from '@cncopy/ui';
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

/**
 * 「GitHub 官方下载」跳转链接：点击后立即给出反馈（按钮短暂转 loading + toast），
 * 覆盖「新标签页打开 → 后端 302 → 再跳 GitHub」这段无反馈等待，避免用户重复点击。
 * 若带 ref(SEO 归因来源),透传到后端 /go/github/{id}?ref= 用于转化统计。
 */
function OfficialLink({ assetId, label, ref }: { assetId: number; label: string; ref?: string }) {
  const [pending, setPending] = useState(false);
  const href = ref
    ? `/go/github/${assetId}?ref=${encodeURIComponent(ref)}`
    : `/go/github/${assetId}`;

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      aria-disabled={pending}
      onClick={() => {
        setPending(true);
        showToast('正在跳转下载…');
        // 若用户停留在本页（新标签页打开），2s 后复位按钮态，允许再次触发。
        window.setTimeout(() => setPending(false), 2000);
      }}
      className={`inline-flex items-center whitespace-nowrap border border-[var(--color-border)] px-5 py-2 text-sm font-medium text-[var(--color-muted-foreground)] no-underline transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)] ${
        pending ? 'pointer-events-none opacity-60' : ''
      }`}
    >
      {pending ? '正在跳转下载…' : label}
    </a>
  );
}

export default function AssetList({
  assets,
  githubVisibility,
  downloadOrigin,
  purchaseUrl,
  freeDirect,
  ref,
}: {
  assets: AssetRow[];
  githubVisibility: ProjectVisibility;
  /** 兑换码下载直链 origin(含协议),本地开发指向本地 gateway。 */
  downloadOrigin: string;
  /** 兑换码购买入口(外部平台),非空时在「无兑换码」态展示「去购买」引导。 */
  purchaseUrl?: string;
  /** 可选：访客免费高速直链公开配置。 */
  freeDirect?: PublicFreeDirectConfig;
  /** SEO 归因来源(如教程 slug),透传到渠道下载链接 ?ref=。 */
  ref?: string;
}) {
  if (assets.length === 0) {
    return (
      <EmptyState
        title="暂无下载文件"
        description="该版本暂无可下载的二进制文件，可切换其他版本或平台筛选，或前往 GitHub 官方查看发布。"
      />
    );
  }

  const showOfficial = githubVisibility !== ProjectVisibility.DISABLED;
  const officialLabel =
    githubVisibility === ProjectVisibility.AUTH_REQUIRED ? 'GitHub 官方下载（需授权）' : 'GitHub 官方下载';

  return (
    <ul className="space-y-3">
      {assets.map((asset) => {
        const c = classifyAsset(asset.name);
        // 手动上传资产的 browser_download_url 为 local://，无 GITHUB 分发；隐藏「GitHub 官方下载」按钮，
        // 避免点击后 404。GitHub 资产必有 GITHUB 分发。
        const hasGithub = asset.distributions.some((d) => d.type === DistributionType.GITHUB);
        return (
          <li
            key={asset.id}
            className="group border border-[var(--color-border)] bg-[var(--color-card-background)] p-4 transition-all hover:border-[var(--color-foreground)] hover:shadow-[3px_3px_0_0_var(--color-border)] sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="font-data break-all text-[15px] font-semibold text-[var(--color-foreground)]">
                  {asset.name}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-[var(--color-muted-foreground)]">
                  <span className="border border-[var(--color-border)] px-1.5 py-0.5 text-xs">
                    {isPortableAsset(asset.name)
                      ? '跨平台 / 源码'
                      : `${PLATFORM_LABEL[c.platform] ?? c.platform} · ${ARCH_LABEL[c.arch] ?? c.arch}`}
                  </span>
                  {asset.size > 0 ? (
                    <span className="font-data text-xs">{formatBytes(asset.size)}</span>
                  ) : null}
                </div>
                {asset.digest ? (
                  <div className="mt-2 flex items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
                    <span className="font-data" title={asset.digest}>
                      SHA-256:{asset.digest.slice(0, 16)}…
                    </span>
                    <button
                      type="button"
                      onClick={() => copyDigest(asset.digest as string)}
                      className="border border-[var(--color-border)] px-1.5 py-0.5 text-[var(--color-foreground)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
                    >
                      复制
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-2">
                <RedeemDownload
                  assetId={asset.id}
                  downloadOrigin={downloadOrigin}
                  purchaseUrl={purchaseUrl}
                  freeDirect={freeDirect}
                />
                {showOfficial && hasGithub ? (
                  <OfficialLink assetId={asset.id} label={officialLabel} ref={ref} />
                ) : null}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}