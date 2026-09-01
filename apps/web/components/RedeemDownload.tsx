'use client';

import { useEffect, useMemo, useState } from 'react';
import { showToast } from '@cncopy/ui';
import { CheckCircleIcon } from './icons';

interface RedeemDownloadProps {
  assetId: number;
  /** 兑换码下载直链 origin(含协议),由服务端按 Host 解析,本地开发指向本地 gateway。 */
  downloadOrigin: string;
}

/** 兑换码错误码 → 友好中文(不泄露内部实现,§24)。 */
const ERROR_MESSAGES: Record<string, string> = {
  REDEEM_INVALID: '兑换码无效',
  REDEEM_EXPIRED: '兑换码已过期',
  REDEEM_LIMIT_REACHED: '该兑换码使用次数已用尽',
  REDEEM_SCOPE_MISMATCH: '该兑换码不适用于此文件',
  RATE_LIMITED: '操作过于频繁,请稍后再试',
  ASSET_NOT_FOUND: '下载文件不存在',
  UPSTREAM_UNAVAILABLE: '下载服务暂时不可用,请稍后再试',
  INVALID_ARGUMENT: '提交内容不合法',
};

function formatRemaining(ms: number): string {
  if (ms <= 0) return '已过期';
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m > 0) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast('直链已复制', 'success');
  } catch {
    // 剪贴板不可用(如非 HTTPS)时回退到选中提示。
    showToast('复制失败,请手动复制', 'error');
  }
}

/**
 * 兑换码 → 高速直链入口。
 * 输入兑换码 → POST /api/redeem 拿 ticket → 展示直链 + 复制 + 有效期倒计时。
 */
export default function RedeemDownload({ assetId, downloadOrigin }: RedeemDownloadProps) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [maxRequests, setMaxRequests] = useState<number | null>(null);

  const directUrl = ticket ? `${downloadOrigin}/d/${ticket}` : null;

  // 有效期倒计时(每秒刷新,expiresAt 由后端返回)。
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);

  const remainingMs = useMemo(() => {
    if (!expiresAt) return null;
    const t = new Date(expiresAt).getTime();
    return Number.isFinite(t) ? t - nowMs : null;
  }, [expiresAt, nowMs]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setError('请输入兑换码');
      return;
    }
    setLoading(true);
    setError(null);
    setTicket(null);
    setExpiresAt(null);
    setMaxRequests(null);
    try {
      const res = await fetch('/api/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_id: assetId, code: trimmed }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ticket) {
        // 不自动跳转:兑换成功后展示直链与回退提示,避免扣码后直连网关不可达
        // 导致用户直接看到 502 却无法补救(上方官方/网盘按钮始终可用)。
        setTicket(data.ticket);
        if (typeof data.expires_at === 'string') setExpiresAt(data.expires_at);
        if (typeof data.max_requests === 'number') setMaxRequests(data.max_requests);
      } else {
        const errCode = data?.error ?? 'UNKNOWN';
        setError(ERROR_MESSAGES[errCode] ?? '兑换失败,请稍后再试');
      }
    } catch {
      setError('网络错误,请稍后再试');
    } finally {
      setLoading(false);
    }
  }

  if (ticket && directUrl) {
    const expired = remainingMs !== null && remainingMs <= 0;
    return (
      <div className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] p-3 text-sm">
        <div className="flex items-center gap-2 font-medium text-[var(--color-foreground)]">
          <CheckCircleIcon className="h-4 w-4 text-[var(--color-primary)]" /> 兑换成功，高速直链已就绪
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <a
            href={directUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center rounded-md bg-[var(--color-primary)] px-4 py-2 text-sm font-medium text-[var(--color-primary-foreground)] no-underline transition-colors hover:opacity-90"
          >
            立即下载
          </a>
          <button
            type="button"
            onClick={() => void copyText(directUrl)}
            className="inline-flex items-center rounded-md border border-[var(--color-border)] px-4 py-2 text-sm font-medium text-[var(--color-foreground)] transition-colors hover:bg-[var(--color-border)]"
          >
            复制直链
          </button>
          {remainingMs !== null && (
            <span className={`text-xs ${expired ? 'text-[var(--color-danger)]' : 'text-[var(--color-muted-foreground)]'}`}>
              {expired ? '直链已过期' : `剩余 ${formatRemaining(remainingMs)}`}
              {maxRequests != null ? ` · 可用 ${maxRequests} 次` : ''}
            </span>
          )}
        </div>
        <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
          直链有时效;若无法访问,可改用上方「官方下载」或网盘渠道。
        </p>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center whitespace-nowrap rounded-md border border-[var(--color-primary)] px-4 py-2 text-sm font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary)]/10"
      >
        兑换码下载
      </button>
    );
  }

  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-2 sm:w-auto">
      <div className="flex gap-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="输入兑换码"
          autoFocus
          className="w-36 rounded-md border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2 text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
        />
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center whitespace-nowrap rounded-md bg-[var(--color-primary)] px-4 py-2 text-sm font-medium text-[var(--color-primary-foreground)] transition-colors hover:opacity-90 disabled:opacity-50"
        >
          {loading ? '兑换中…' : '兑换'}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError(null);
            setCode('');
          }}
          className="rounded-md border border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-border)]"
        >
          取消
        </button>
      </div>
      {error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
    </form>
  );
}
