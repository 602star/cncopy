'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDialogLifecycle } from '@cncopy/ui';
import type { ResolvedAd } from '@cncopy/services';

/**
 * 弹窗广告(侵入式,须克制):
 * - 延时弹出(默认 8s),而非进站即弹;
 * - 频控:localStorage 记录,同一广告位 24h 内最多弹一次;
 * - 复用 @cncopy/ui useDialogLifecycle:焦点陷阱 / Esc / 焦点还原 / 进出场动画 / body 滚动锁;
 * - 弹出即记 viewable(无需 IntersectionObserver);click 走 /go/ad/:id;
 * - SSR 阶段不渲染(初始 closed),客户端水合后延时弹出。
 * 注:弹窗对 SEO/移动端体验有负面影响,生产环境应结合 device_rule 限桌面、
 * 并默认低频。rendered 事件仍由服务端 AdSlot 记录(表示本页已投放)。
 */
const POPUP_DELAY_MS = 8000;
const POPUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24h

export default function AdPopup({ ad }: { ad: ResolvedAd }) {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const viewedRef = useRef(false);
  const close = useCallback(() => setOpen(false), []);
  const { mounted, visible, panelRef } = useDialogLifecycle(open, close);

  useEffect(() => {
    try {
      const key = `cncopy_ad_popup_${ad.placementId}`;
      const last = Number(window.localStorage.getItem(key) ?? 0);
      const now = Date.now();
      if (last && now - last < POPUP_INTERVAL_MS) return;

      const timer = window.setTimeout(() => {
        try {
          window.localStorage.setItem(key, String(Date.now()));
        } catch {
          // 频控写入失败不影响弹出。
        }
        setOpen(true);
        if (!viewedRef.current) {
          viewedRef.current = true;
          void fetch('/api/ad/viewable', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ placementId: ad.placementId }),
            keepalive: true,
          }).catch(() => {
            // 静默:统计失败不影响弹出。
          });
        }
      }, POPUP_DELAY_MS);
      return () => clearTimeout(timer);
    } catch {
      // localStorage 不可用(隐私模式等):放弃频控,直接延时弹出。
    }
  }, [ad.placementId]);

  if (!mounted || broken) return null;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-[var(--color-overlay)] p-4 transition-opacity duration-200 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="广告"
      onClick={close}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative w-full max-w-sm overflow-hidden rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          data-autofocus
          aria-label="关闭广告"
          onClick={close}
          className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-background)]/85 text-sm leading-none text-[var(--color-muted-foreground)] backdrop-blur-sm transition-colors hover:text-[var(--color-foreground)]"
        >
          ✕
        </button>
        <div className="border-b border-[var(--color-border)] px-3 py-1.5">
          <span className="text-[10px] leading-none text-[var(--color-muted-foreground)]">广告</span>
        </div>
        <a href={`/go/ad/${ad.placementId}`} rel="sponsored noopener" className="block">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={ad.imageUrl}
            alt={ad.alt}
            decoding="async"
            onError={() => {
              setBroken(true);
              setOpen(false);
            }}
            className="w-full object-contain"
          />
        </a>
      </div>
    </div>
  );
}
