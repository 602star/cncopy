'use client';

import { useEffect, useState } from 'react';
import type { ResolvedAd, ResolvedSlot } from '@cncopy/services';
import AdPopup from './AdPopup';
import AdSponsors from './AdSponsors';
import AdUnit from './AdUnit';

export function claimAd(ad: ResolvedAd, siteId: number, popup: boolean, now = Date.now()) {
  const cap = ad.frequencyCap;
  if (!cap && !popup) return true;
  try {
    if (!cap) {
      const key = 'cncopy_ad_popup_' + ad.placementId;
      const previous = localStorage.getItem(key);
      if (previous && now - Number(previous) < 86400000) return false;
      localStorage.setItem(key, String(now));
      return true;
    }
    const key = 'cncopy_ad_' + siteId + '_' + ad.campaignId;
    const history: number[] = JSON.parse(localStorage.getItem(key) ?? '[]');
    const recent = history.filter(
      (t) => Number.isFinite(t) && t <= now && t > now - cap.window_minutes * 60000,
    );
    if (recent.length >= cap.max_impressions) return false;
    localStorage.setItem(key, JSON.stringify([...recent, now]));
    return true;
  } catch {
    // 无法持久化时跳过限频广告，避免反复弹窗。
    return false;
  }
}

function report(placementId: number, event: 'viewable' | 'rendered') {
  void fetch('/api/ad/viewable', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ placementId, event }),
    keepalive: true,
  }).catch(() => {});
}

export default function CappedSlot({ slot, siteId }: { slot: ResolvedSlot; siteId: number }) {
  const [ads, setAds] = useState<ResolvedAd[]>([]);
  const popup = slot.format === 'popup';
  useEffect(() => {
    let cancelled = false;
    function deliver() {
      if (cancelled) return;
      const selected: ResolvedAd[] = [];
      for (const ad of [...slot.ads, ...(slot.alternatives ?? [])]) {
        if (!claimAd(ad, siteId, popup)) continue;
        selected.push(ad);
        report(ad.placementId, 'rendered');
        if (popup) report(ad.placementId, 'viewable');
        if (selected.length === slot.ads.length) break;
      }
      setAds(selected);
    }
    function onReady() {
      if (popup && document.hidden) {
        document.addEventListener('visibilitychange', onReady, { once: true });
        return;
      }
      if (navigator.locks) void navigator.locks.request('cncopy-ads', deliver).catch(() => {});
      else deliver();
    }
    const timer = setTimeout(onReady, popup ? 8000 : 0);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onReady);
      clearTimeout(timer);
    };
  }, [slot, siteId, popup]);

  if (!ads[0]) return null;
  if (popup) return <AdPopup ad={ads[0]} />;
  if (slot.format === 'sponsors') return <AdSponsors ads={ads} />;
  return (
    <div className="flex flex-col gap-4">
      {ads.map((ad) => (
        <AdUnit key={ad.placementId} ad={ad} />
      ))}
    </div>
  );
}
