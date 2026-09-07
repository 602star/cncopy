'use client';

import { useState } from 'react';
import type { ResolvedAd } from '@cncopy/services';

/**
 * 赞助商墙(参考 sponsor wall / logo showcase 形态,spec §12):
 * - 响应式 logo 网格,保持 logo 比例不拉伸;
 * - 每个 logo 可点击(有 target_url 时走平台跳转以记录 click);
 * - 破图静默隐藏;右上角「广告」合规标识。
 * 事件:rendered 由服务端 AdSlot 记录;click 走 /go/ad/:id。
 */
export default function AdSponsors({ ads }: { ads: ResolvedAd[] }) {
  if (ads.length === 0) return null;
  return (
    <section className="mt-10" aria-label="合作伙伴">
      <div className="mb-4 flex items-center gap-3">
        <h3 className="font-data text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)]">
          合作伙伴
        </h3>
        <span className="h-px flex-1 bg-[var(--color-border)]" />
        <span className="text-[10px] leading-none text-[var(--color-muted-foreground)]">广告</span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {ads.map((ad) => (
          <SponsorLogo key={ad.placementId} ad={ad} />
        ))}
      </div>
    </section>
  );
}

function SponsorLogo({ ad }: { ad: ResolvedAd }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;

  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={ad.imageUrl}
      alt={ad.alt}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
      className="max-h-10 max-w-full object-contain"
    />
  );

  return (
    <a
      href={ad.targetUrl ? `/go/ad/${ad.placementId}` : undefined}
      rel="sponsored noopener"
      title={ad.alt}
      aria-label={ad.alt}
      className="flex h-16 items-center justify-center rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] px-4 transition-colors hover:border-[var(--color-primary)]/40"
    >
      {img}
    </a>
  );
}
