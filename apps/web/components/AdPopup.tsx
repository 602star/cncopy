'use client';

import { useCallback, useState } from 'react';
import { useDialogLifecycle } from '@cncopy/ui';
import type { ResolvedAd } from '@cncopy/services';

/** 延时和活动频控由 CappedSlot 在弹出前执行。 */
export default function AdPopup({ ad }: { ad: ResolvedAd }) {
  const [open, setOpen] = useState(true);
  const [broken, setBroken] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const { mounted, visible, panelRef } = useDialogLifecycle(open, close);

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
        <a href={ad.targetUrl ? `/go/ad/${ad.placementId}` : undefined} rel="sponsored noopener" className="block">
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
