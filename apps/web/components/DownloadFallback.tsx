'use client';

import { useEffect, useState } from 'react';
import type { DownloadAlternative } from '@cncopy/services';

const RETRYABLE = new Set([
  'UPSTREAM_ERROR',
  'WAITER_TIMEOUT',
  'DRAINING',
  'TOO_MANY_REQUESTS',
  'INTERNAL',
]);

export interface TransferStatus {
  state: string;
  outcome: string | null;
  is_range: boolean;
  alternatives?: DownloadAlternative[];
  attempt_id?: string | null;
  freshClick?: boolean;
  pending_requests?: number;
  refunded?: boolean;
}

export default function DownloadFallback({
  transfer,
  sourceRef,
}: {
  transfer: TransferStatus;
  sourceRef?: string;
}) {
  const choices = transfer.alternatives ?? [];
  const automatic =
    transfer.freshClick &&
    transfer.state === 'failed' &&
    !transfer.is_range &&
    RETRYABLE.has(transfer.outcome ?? '')
      ? choices.find((c) => c.automatic)
      : undefined;
  const [remaining, setRemaining] = useState<number | null>(automatic ? 5 : null);
  const link = (c: DownloadAlternative) =>
    `/go/${c.channel}/${c.id}${sourceRef ? '?ref=' + encodeURIComponent(sourceRef) : ''}`;
  const target = automatic ? link(automatic) : null;

  useEffect(() => {
    if (!target || remaining === null) return;
    // 切到后台时取消倒计时。只跳转一次，不重新签发票据。
    const cancelIfHidden = () => {
      if (document.hidden) setRemaining(null);
    };
    document.addEventListener('visibilitychange', cancelIfHidden);
    const timer = setTimeout(() => {
      if (document.hidden) {
        setRemaining(null);
        return;
      }
      if (remaining > 1) setRemaining(remaining - 1);
      else {
        setRemaining(null);
        window.location.assign(target);
      }
    }, 1000);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', cancelIfHidden);
    };
  }, [target, remaining]);

  if (!choices.length) return null;
  return (
    <div className="mt-3 space-y-2 border-t border-[var(--color-border)] pt-3">
      {automatic && remaining !== null ? (
        <p className="text-sm">
          {remaining} 秒后切换到{automatic.label}，无需再次兑换。
          <button type="button" className="ml-2 underline" onClick={() => setRemaining(null)}>
            取消切换
          </button>
        </p>
      ) : (
        <p className="text-sm">可选择备用渠道，无需再次兑换。</p>
      )}
      <div className="flex flex-wrap gap-2">
        {choices.map((c) => (
          <a
            key={c.channel + c.id}
            href={link(c)}
            target="_blank"
            rel="noreferrer noopener"
            onClick={() => setRemaining(null)}
            className="border border-[var(--color-border)] px-3 py-2 text-xs font-medium hover:underline"
          >
            {c.label}
            {c.accessCode ? ` · 提取码 ${c.accessCode}` : ''}
          </a>
        ))}
      </div>
      {choices.some((c) => c.channel === 'pan') && (
        <p className="text-xs text-[var(--color-muted-foreground)]">
          网盘按项目提供，请核对版本和安装包名称。
        </p>
      )}
    </div>
  );
}
