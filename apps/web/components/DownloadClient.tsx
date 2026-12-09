'use client';

import { useEffect, useMemo, useState } from 'react';
import { classifyAsset, isPortableAsset } from '@cncopy/shared/asset-classifier';
import type { ProjectVisibility } from '@cncopy/shared/enums';
import type { PublicFreeDirectConfig } from '@cncopy/services';
import AssetList, { type AssetRow } from './AssetList';
import { CheckCircleIcon } from './icons';

interface ReleaseOption {
  tag: string;
  name: string | null;
  prerelease: boolean;
  /** 已格式化的发布日期(YYYY-MM-DD,上海时区);无则 null。 */
  publishedAt: string | null;
}

interface DownloadClientProps {
  releases: ReleaseOption[];
  assetsByTag: Record<string, AssetRow[]>;
  githubVisibility: ProjectVisibility;
  /** 兑换码下载直链 origin(含协议),本地开发指向本地 gateway。 */
  downloadOrigin: string;
  /** 兑换码购买入口(外部平台),非空时在「无兑换码」态展示「去购买」引导。 */
  purchaseUrl?: string;
  /** 可选：访客免费高速直链公开配置。 */
  freeDirect?: PublicFreeDirectConfig;
  /** SEO 归因来源(如教程 slug)，透传到渠道下载链接 ?ref=，用于转化统计。 */
  sourceRef?: string;
}

type PlatformFilter = 'all' | 'windows' | 'macos' | 'linux' | 'android' | 'other';
type ArchFilter = 'all' | 'x64' | 'x86' | 'arm64' | 'arm32' | 'universal' | 'other';

const PLATFORM_TABS: { key: PlatformFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'windows', label: 'Windows' },
  { key: 'macos', label: 'macOS' },
  { key: 'linux', label: 'Linux' },
  { key: 'android', label: 'Android' },
  { key: 'other', label: '其他' },
];

const ARCH_TABS: { key: ArchFilter; label: string }[] = [
  { key: 'all', label: '全部架构' },
  { key: 'x64', label: 'x64' },
  { key: 'arm64', label: 'ARM64' },
  { key: 'arm32', label: 'ARM32' },
  { key: 'x86', label: 'x86' },
  { key: 'universal', label: '通用' },
  { key: 'other', label: '其他' },
];

/** 依据 UA 检测当前系统,返回 platform 过滤键(仅 client 端可用)。 */
function detectPlatform(): PlatformFilter {
  if (typeof navigator === 'undefined') return 'all';
  const ua = navigator.userAgent;
  const platform = navigator.platform ?? '';
  if (/Mac|iPhone|iPad|iPod/i.test(platform) || /Macintosh/i.test(ua)) return 'macos';
  if (/Win/i.test(platform) || /Windows/i.test(ua)) return 'windows';
  if (/Android/i.test(ua)) return 'android';
  if (/Linux|X11/i.test(platform) || /Linux/i.test(ua)) return 'linux';
  return 'all';
}

/** 依据 UA 检测当前 CPU 架构,返回 arch 过滤键(仅 client 端可用)。 */
function detectArch(): ArchFilter {
  if (typeof navigator === 'undefined') return 'all';
  const ua = navigator.userAgent;
  if (/aarch64|arm64|armv[89]/i.test(ua)) return 'arm64';
  if (/armv[0-7]|armeabi/i.test(ua)) return 'arm32';
  if (/x86_64|amd64|x64|win64|wow64/i.test(ua)) return 'x64';
  if (/i[3-6]86|\bx86\b/i.test(ua)) return 'x86';
  return 'all';
}

export default function DownloadClient({
  releases,
  assetsByTag,
  githubVisibility,
  downloadOrigin,
  purchaseUrl,
  freeDirect,
  sourceRef,
}: DownloadClientProps) {
  // 默认选中第一个稳定版;若无稳定版则回退到最新(可能是预发布)。
  const defaultTag = releases.find((r) => !r.prerelease)?.tag ?? releases[0]?.tag ?? '';
  const [tag, setTag] = useState(defaultTag);
  const [platform, setPlatform] = useState<PlatformFilter>('all');
  const [arch, setArch] = useState<ArchFilter>('all');
  const [detected, setDetected] = useState<PlatformFilter | null>(null);
  const [detectedArch, setDetectedArch] = useState<ArchFilter | null>(null);
  const [detectFallback, setDetectFallback] = useState(false);
  const [autoApplied, setAutoApplied] = useState(false);

  // 从 URL ?tag= / ?ref= 读取：tag 用于定位版本，ref 用于 SEO 归因透传。
  const [urlRef, setUrlRef] = useState<string | undefined>(sourceRef);
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get('tag');
    if (t && releases.some((r) => r.tag === t)) setTag(t);
    const r = sp.get('ref');
    if (r) setUrlRef(r);
    const p = sp.get('platform');
    if (p && (PLATFORM_TABS.some((x) => x.key === p))) setPlatform(p as PlatformFilter);
    const a = sp.get('arch');
    if (a && (ARCH_TABS.some((x) => x.key === a))) setArch(a as ArchFilter);
  }, []);

  // 首屏自动检测当前系统并预筛,免去手动点「检测当前系统」这一步。
  useEffect(() => {
    autoDetect();
  }, []);

  // 切换版本后,若筛选仍来自自动检测,则按新版本重新判断是否需要回退到「全部」。
  useEffect(() => {
    if (!autoApplied) return;
    autoDetect();
  }, [tag]);

  // 筛选/版本状态持久化到 URL(不产生历史记录,刷新/分享不丢上下文)。
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (tag && tag !== defaultTag) sp.set('tag', tag);
    else sp.delete('tag');
    if (platform !== 'all') sp.set('platform', platform);
    else sp.delete('platform');
    if (arch !== 'all') sp.set('arch', arch);
    else sp.delete('arch');
    // 保留 ref(归因)与其它未知参数不动。
    const qs = sp.toString();
    const next = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    history.replaceState(null, '', next);
  }, [tag, platform, arch]);

  const assets = assetsByTag[tag] ?? [];

  const filtered = useMemo(() => {
    return assets.filter((a) => {
      // 跨平台/源码包(归档、tarball、源码)在任何筛选下都保留,避免「找不到文件」。
      if (isPortableAsset(a.name)) return true;
      const c = classifyAsset(a.name);
      if (platform !== 'all' && c.platform !== platform) return false;
      if (arch !== 'all' && c.arch !== arch) return false;
      return true;
    });
  }, [assets, platform, arch]);

  // 基于平台/架构与安装包格式优先级选出 1 个「最适合你电脑」的主推安装包
  const [showOtherAssets, setShowOtherAssets] = useState(false);
  const { recommended, others } = useMemo(() => {
    if (filtered.length <= 1 || platform === 'all') {
      return { recommended: null as AssetRow | null, others: filtered };
    }
    const score = (a: AssetRow): number => {
      if (isPortableAsset(a.name)) return -10;
      const lower = a.name.toLowerCase();
      let s = 10;
      if (platform === 'windows') {
        if (lower.endsWith('.msi')) s += 30;
        else if (lower.endsWith('.exe') && !lower.includes('portable')) s += 25;
        else if (lower.endsWith('.exe')) s += 15;
        else if (lower.endsWith('.zip')) s += 5;
      } else if (platform === 'macos') {
        if (lower.endsWith('.dmg')) s += 30;
        else if (lower.endsWith('.pkg')) s += 25;
        else if (lower.endsWith('.zip')) s += 10;
      } else if (platform === 'linux') {
        if (lower.endsWith('.appimage')) s += 30;
        else if (lower.endsWith('.deb')) s += 25;
        else if (lower.endsWith('.rpm')) s += 20;
        else if (lower.endsWith('.tar.gz') || lower.endsWith('.tar.xz')) s += 10;
      } else if (platform === 'android') {
        if (lower.endsWith('.apk')) s += 30;
      }
      const c = classifyAsset(a.name);
      if (arch !== 'all' && c.arch === arch) s += 15;
      else if (c.arch === 'universal') s += 12;
      return s;
    };
    const sorted = [...filtered].sort((a, b) => score(b) - score(a));
    const top = sorted[0] ?? null;
    if (!top || score(top) < 0) {
      return { recommended: null as AssetRow | null, others: filtered };
    }
    return { recommended: top, others: sorted.slice(1) };
  }, [filtered, platform, arch]);

  function autoDetect() {
    const p = detectPlatform();
    const a = detectArch();
    setDetected(p);
    setDetectedArch(a);

    // 是否存在匹配当前平台/架构的二进制(跨平台/源码包不计入,避免误判为「有匹配」)。
    const hasMatch = assets.some((x) => {
      if (isPortableAsset(x.name)) return false;
      const c = classifyAsset(x.name);
      if (p !== 'all' && c.platform !== p) return false;
      if (a !== 'all' && c.arch !== a) return false;
      return true;
    });

    // 没有适配当前系统的文件时回退到「全部」,避免出现空列表/误导性筛选。
    setDetectFallback(!hasMatch);
    setPlatform(hasMatch ? p : 'all');
    setArch(hasMatch ? a : 'all');
    setAutoApplied(true);
  }

  return (
    <div>
      {/* 版本选择 */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <label
          htmlFor="release-select"
          className="font-data text-xs font-semibold uppercase tracking-widest text-[var(--color-muted-foreground)]"
        >
          版本
        </label>
        <select
          id="release-select"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
          className="border-2 border-[var(--color-foreground)] bg-[var(--color-background)] px-3 py-2 font-data text-sm text-[var(--color-foreground)] focus:outline-none"
        >
          {releases.map((r) => (
            <option key={r.tag} value={r.tag}>
              {r.name ?? r.tag}
              {r.prerelease ? ' (预发布)' : ''}
              {r.publishedAt ? ` · ${r.publishedAt}` : ''}
            </option>
          ))}
        </select>
      </div>

      {/* 平台 + 架构筛选 + 系统检测 */}
      <div role="group" aria-label="平台筛选" className="mb-5 flex items-center gap-2">
        <span className="font-data shrink-0 text-xs font-semibold uppercase tracking-widest text-[var(--color-muted-foreground)]">平台</span>
        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {PLATFORM_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={platform === t.key}
              onClick={() => { setAutoApplied(false); setPlatform(t.key); }}
              className={`shrink-0 whitespace-nowrap border px-3 py-1.5 text-sm transition-all ${
                platform === t.key
                  ? 'border-[var(--color-foreground)] bg-[var(--color-foreground)] font-semibold text-[var(--color-background)]'
                  : 'border-[var(--color-border)] text-[var(--color-muted-foreground)] hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div role="group" aria-label="架构筛选" className="mb-6 flex items-center gap-2">
        <span className="font-data shrink-0 text-xs font-semibold uppercase tracking-widest text-[var(--color-muted-foreground)]">架构</span>
        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {ARCH_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={arch === t.key}
              onClick={() => { setAutoApplied(false); setArch(t.key); }}
              className={`shrink-0 whitespace-nowrap border px-3 py-1.5 text-sm transition-all ${
                arch === t.key
                  ? 'border-[var(--color-foreground)] bg-[var(--color-foreground)] font-semibold text-[var(--color-background)]'
                  : 'border-[var(--color-border)] text-[var(--color-muted-foreground)] hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={autoDetect}
        className="mb-6 inline-flex items-center border-2 border-[var(--color-primary)] px-3 py-1.5 text-sm font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary)]/10"
      >
        检测当前系统
      </button>

      {autoApplied && detected && detected !== 'all' && detectFallback && (
        <p className="mb-4 flex items-center gap-1.5 text-sm text-[var(--color-muted-foreground)]">
          <CheckCircleIcon className="h-4 w-4 text-[var(--color-primary)]" />
          未找到匹配当前系统的版本，已回退显示全部。
        </p>
      )}
      {autoApplied && detected && detected !== 'all' && !detectFallback && (platform !== 'all' || arch !== 'all') && (
        <p className="mb-4 flex items-center gap-1.5 text-sm text-[var(--color-muted-foreground)]">
          <CheckCircleIcon className="h-4 w-4 text-[var(--color-primary)]" />
          已为你筛选{' '}
          <span className="font-medium text-[var(--color-foreground)]">{PLATFORM_TABS.find((t) => t.key === detected)?.label ?? detected}</span>
          {detectedArch && detectedArch !== 'all' && (
            <>
              {' '}平台 ·{' '}
              <span className="font-medium text-[var(--color-foreground)]">{ARCH_TABS.find((t) => t.key === detectedArch)?.label ?? detectedArch}</span>
              {' '}架构
            </>
          )}
          {(!detectedArch || detectedArch === 'all') && ' 平台'}
        </p>
      )}

      {recommended ? (
        <div className="space-y-4">
          <div className="border-2 border-[var(--color-primary)] bg-[var(--color-primary)]/5 p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="bg-[var(--color-primary)] px-2 py-0.5 font-data text-[11px] font-semibold uppercase tracking-wider text-[var(--color-primary-foreground)]">
                最适合你的设备 · 主推安装包
              </span>
              <span className="text-xs text-[var(--color-muted-foreground)]">
                已优先为你挑出最易安装的原生安装包
              </span>
            </div>
            <AssetList
              assets={[recommended]}
              githubVisibility={githubVisibility}
              downloadOrigin={downloadOrigin}
              purchaseUrl={purchaseUrl}
              freeDirect={freeDirect}
              sourceRef={urlRef}
            />
          </div>

          {others.length > 0 ? (
            <div className="border border-[var(--color-border)] bg-[var(--color-card-background)]">
              <button
                type="button"
                aria-expanded={showOtherAssets}
                onClick={() => setShowOtherAssets((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-[var(--color-foreground)] transition-colors hover:bg-[var(--color-background)]"
              >
                <span>其他格式与架构（{others.length} 个文件）</span>
                <span className="font-data text-xs text-[var(--color-muted-foreground)]">
                  {showOtherAssets ? '收起 ▲' : '展开 ▼'}
                </span>
              </button>
              {showOtherAssets ? (
                <div className="border-t border-[var(--color-border)] p-4">
                  <AssetList
                    assets={others}
                    githubVisibility={githubVisibility}
                    downloadOrigin={downloadOrigin}
                    purchaseUrl={purchaseUrl}
                    freeDirect={freeDirect}
                    sourceRef={urlRef}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <AssetList
          assets={filtered}
          githubVisibility={githubVisibility}
          downloadOrigin={downloadOrigin}
          purchaseUrl={purchaseUrl}
          freeDirect={freeDirect}
          sourceRef={urlRef}
        />
      )}
    </div>
  );
}
