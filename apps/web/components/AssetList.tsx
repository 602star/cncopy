'use client';

import type { DownloadSupport } from './RedeemDownload';

import { FollowLink } from './MemberPanel';
import { useState } from 'react';
import { classifyAsset, isPortableAsset } from '@cncopy/shared/asset-classifier';
import { DistributionType, ProjectVisibility } from '@cncopy/shared/enums';
import type { DistributionSummary, PublicFreeDirectConfig } from '@cncopy/services';
import { EmptyState, showToast } from '@cncopy/ui';
import FileCheck from './FileCheck'
import RedeemDownload from './RedeemDownload';

export type AssetRow = {
  release_id?: number;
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

function copyText(text: string, msg: string): void {
  if (typeof navigator === 'undefined') return;
  navigator.clipboard
    .writeText(text)
    .then(() => showToast(msg, 'success'))
    .catch(() => showToast('复制失败', 'error'));
}

function buildVerifyCommand(assetName: string): { shell: string; cmd: string; platform: string } {
  const { platform } = classifyAsset(assetName);
  const safeName = assetName.replace(/["`$\\]/g, '');
  if (platform === 'windows') {
    return {
      platform,
      shell: 'Windows PowerShell',
      cmd: `Get-FileHash -Algorithm SHA256 ".\\${safeName}"`,
    };
  }
  if (platform === 'macos') {
    return {
      platform,
      shell: 'macOS 终端',
      cmd: `shasum -a 256 ~/Downloads/"${safeName}"`,
    };
  }
  return {
    platform,
    shell: 'Linux / 终端',
    cmd: `sha256sum "${safeName}"`,
  };
}

function PostDownloadGuide({ asset, onClose }: { asset: AssetRow; onClose: () => void }) {
  const verify = buildVerifyCommand(asset.name);
  const isMac = verify.platform === 'macos';
  return (
    <div
      role="region"
      aria-label="下载后校验与安装指引"
      className="mb-4 border-2 border-[var(--color-primary)] bg-[var(--color-card-background)] p-4 sm:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-data text-xs font-semibold uppercase tracking-widest text-[var(--color-primary)]">
            下载后指引 · Post-Download Guide
          </p>
          <p className="mt-1 text-sm font-semibold text-[var(--color-foreground)] break-all">
            {asset.name}
          </p>
        </div>
        <FollowLink />
        <button
          type="button"
          onClick={onClose}
          className="border border-[var(--color-border)] px-2 py-0.5 text-xs text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
        >
          关闭
        </button>
      </div>

      <div className="mt-3 space-y-2.5 text-xs text-[var(--color-muted-foreground)]">
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span>完整性校验命令（{verify.shell}）：</span>
            <button
              type="button"
              onClick={() => copyText(verify.cmd, '校验命令已复制')}
              className="border border-[var(--color-border)] px-2 py-0.5 text-[var(--color-foreground)] hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
            >
              复制命令
            </button>
          </div>
          <pre className="overflow-x-auto border border-[var(--color-border)] bg-[var(--color-background)] p-2 font-data text-[11px] text-[var(--color-foreground)]">
            {verify.cmd}
          </pre>
          {asset.digest ? (
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-data break-all">预期 SHA-256：{asset.digest}</span>
              <button
                type="button"
                onClick={() => copyText(asset.digest as string, '校验值已复制')}
                className="border border-[var(--color-border)] px-1.5 py-0.5 text-[var(--color-foreground)] hover:border-[var(--color-primary)]"
              >
                复制摘要
              </button>
            </div>
          ) : null}
        </div>

        <FileCheck key={asset.id} digest={asset.digest}/>
        {isMac ? (
          <div className="border-t border-[var(--color-border)] pt-2.5">
            <p className="font-medium text-[var(--color-foreground)]">
              macOS 提示「已损坏」或「无法验证开发者」？
            </p>
            <p className="mt-1">
              可在「系统设置 → 隐私与安全性」底部点击「仍要打开」，或在终端执行：
            </p>
            <div className="mt-1 flex items-center gap-2">
              <code className="font-data border border-[var(--color-border)] bg-[var(--color-background)] px-2 py-1 text-[11px] text-[var(--color-foreground)]">
                xattr -cr ~/Downloads/&quot;{asset.name.replace(/["`$\\]/g, '')}&quot;
              </code>
              <button
                type="button"
                onClick={() =>
                  copyText(`xattr -cr ~/Downloads/"${asset.name.replace(/["`$\\]/g, '')}"`, 'macOS 解除隔离命令已复制')
                }
                className="border border-[var(--color-border)] px-2 py-0.5 text-[var(--color-foreground)] hover:border-[var(--color-primary)]"
              >
                复制
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 「GitHub 官方下载」跳转链接：点击后立即给出反馈（按钮短暂转 loading + toast），
 * 覆盖「新标签页打开 → 后端 302 → 再跳 GitHub」这段无反馈等待，避免用户重复点击。
 * 若带 ref(SEO 归因来源),透传到后端 /go/github/{id}?ref= 用于转化统计。
 */
function OfficialLink({
  assetId,
  label,
  sourceRef,
  onStart,
}: {
  assetId: number;
  label: string;
  sourceRef?: string;
  onStart?: () => void;
}) {
  const [pending, setPending] = useState(false);
  const href = sourceRef
    ? `/go/github/${assetId}?ref=${encodeURIComponent(sourceRef)}`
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
        onStart?.();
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
  support,
  hasPan=false,
  directEnabled=true,
  githubVisibility,
  downloadOrigin,
  purchaseUrl,
  freeDirect,
  sourceRef,
}: {
  assets: AssetRow[];
  support?: DownloadSupport;
  hasPan?: boolean;
  directEnabled?:boolean;
  githubVisibility: ProjectVisibility;
  /** 兑换码下载直链 origin(含协议),本地开发指向本地 gateway。 */
  downloadOrigin: string;
  /** 兑换码购买入口(外部平台),非空时在「无兑换码」态展示「去购买」引导。 */
  purchaseUrl?: string;
  /** 可选：访客免费高速直链公开配置。 */
  freeDirect?: PublicFreeDirectConfig;
  /** SEO 归因来源(如教程 slug),透传到渠道下载链接 ?ref=。 */
  sourceRef?: string;
}) {
  const [guideAsset, setGuideAsset] = useState<AssetRow | null>(null);

  if (assets.length === 0) {
    return (
      <EmptyState
        title="暂无下载文件"
        description="该版本暂未提供安装包。"
      />
    );
  }

  const showOfficial = githubVisibility !== ProjectVisibility.DISABLED;
  return (
    <div>
      {guideAsset ? (
        <PostDownloadGuide asset={guideAsset} onClose={() => setGuideAsset(null)} />
      ) : null}
      <ul className="space-y-3">
      {assets.map((asset) => {
        const c = classifyAsset(asset.name);
        // 手动上传资产的 browser_download_url 为 local://，无 GITHUB 分发；隐藏「GitHub 官方下载」按钮，
        // 避免点击后 404。GitHub 资产必有 GITHUB 分发。
        const hasGithub = asset.distributions.find((d) =>
          d.type === DistributionType.GITHUB && (d.status === 'READY' || d.status === 'AUTH_REQUIRED'));
        const officialLabel = githubVisibility === ProjectVisibility.AUTH_REQUIRED || hasGithub?.status === 'AUTH_REQUIRED'
          ? 'GitHub 官方下载（需授权）' : 'GitHub 官方下载';
        return (
          <li
            key={asset.id}
            id={'file-'+asset.id} style={{scrollMarginTop:96}}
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
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
                  {asset.digest ? (
                    <>
                      <span className="font-data" title={asset.digest}>
                        SHA-256:{asset.digest.slice(0, 16)}…
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(asset.digest as string, '校验值已复制')}
                        className="border border-[var(--color-border)] px-1.5 py-0.5 text-[var(--color-foreground)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)]"
                      >
                        复制
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setGuideAsset(asset)}
                    className="border border-[var(--color-border)] px-1.5 py-0.5 text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)]"
                  >
                    校验与安装指引
                  </button>
                </div>
              </div>

              <div className="flex min-w-0 max-w-full flex-wrap gap-2">
                {!directEnabled && !(showOfficial && hasGithub) &&
                  (hasPan ? <a className="underline" href="#pan-downloads">查看网盘渠道</a>
                    : <a className="underline" href="/contact">暂无下载渠道，联系站点</a>)}
                {directEnabled&&<RedeemDownload support={support} fileName={asset.name}
                  hasPan={hasPan}
                  hasOfficial={showOfficial && !!hasGithub}
                  releaseId={asset.release_id}
                  sourceRef={sourceRef}
                  assetId={asset.id}
                  downloadOrigin={downloadOrigin}
                  purchaseUrl={purchaseUrl}
                  freeDirect={freeDirect?.maxFileMb && asset.size > freeDirect.maxFileMb * 1024 * 1024 ? undefined : freeDirect}
                />}
                {showOfficial && hasGithub ? (
                  <OfficialLink
                    assetId={asset.id}
                    label={officialLabel}
                    sourceRef={sourceRef}
                    onStart={() => setGuideAsset(asset)}
                  />
                ) : null}
              </div>
            </div>
          </li>
        );
      })}
      </ul>
    </div>
  );
}