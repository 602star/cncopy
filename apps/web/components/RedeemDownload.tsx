'use client';

import { useEffect, useMemo, useState } from 'react';
import { showToast } from '@cncopy/ui';
import { CheckCircleIcon } from './icons';

interface RedeemDownloadProps {
  assetId: number;
  /** 兑换码下载直链 origin(含协议),由服务端按 Host 解析,本地开发指向本地 gateway。 */
  downloadOrigin: string;
  /** 兑换码购买入口(外部平台),非空时在「无兑换码」态展示「去购买」引导。 */
  purchaseUrl?: string;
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
 * 高速直链下载入口(主按钮)。
 * 输入兑换码 → POST /api/redeem 拿 ticket → 展示直链 + 复制 + 有效期倒计时。
 * 无兑换码时引导用户前往 GitHub 官方下载 / 网盘,并提供可选的「去购买」外链。
 */
export default function RedeemDownload({
  assetId,
  downloadOrigin,
  purchaseUrl,
}: RedeemDownloadProps) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [maxRequests, setMaxRequests] = useState<number | null>(null);
  // 被限流时后端返回的「重试等待秒数」：用于展示可操作文案 + 自动重试倒计时。
  const [retryAfter, setRetryAfter] = useState<number | null>(null);
  // 直链「下载文件」点击后的首字节反馈态：覆盖「新标签页打开 → 网关回源 → 首个字节」这段无反馈等待。
  const [downloadStarting, setDownloadStarting] = useState(false);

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

  // 被限流时每秒刷新剩余等待秒数，自动归零后清除提示。
  const [retryLeft, setRetryLeft] = useState<number | null>(null);
  useEffect(() => {
    if (retryAfter == null) {
      setRetryLeft(null);
      return;
    }
    setRetryLeft(retryAfter);
    const id = setInterval(() => {
      setRetryLeft((prev) => {
        if (prev == null) return prev;
        const next = prev - 1;
        if (next <= 0) {
          setRetryAfter(null);
          return null;
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [retryAfter]);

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
    setRetryAfter(null);
    try {
      const res = await fetch('/api/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset_id: assetId, code: trimmed }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ticket) {
        setTicket(data.ticket);
        if (typeof data.expires_at === 'string') setExpiresAt(data.expires_at);
        if (typeof data.max_requests === 'number') setMaxRequests(data.max_requests);
      } else {
        const errCode = data?.error ?? 'UNKNOWN';
        // 限流时后端附带 retry_after_seconds，用于展示「X 秒后可重试」并自动倒计时。
        if (errCode === 'RATE_LIMITED' && typeof data?.retry_after_seconds === 'number') {
          setRetryAfter(Math.max(1, Math.ceil(data.retry_after_seconds)));
        }
        setError(ERROR_MESSAGES[errCode] ?? '兑换失败,请稍后再试');
      }
    } catch {
      setError('网络错误,请稍后再试');
    } finally {
      setLoading(false);
    }
  }

  // 直链过期后允许重新输入兑换码，回到表单态（无需刷新整页）。
  function resetRedeem() {
    setTicket(null);
    setExpiresAt(null);
    setMaxRequests(null);
    setCode('');
    setError(null);
    // open 已为 true，自然回到表单分支。
  }

  if (ticket && directUrl) {
    const expired = remainingMs !== null && remainingMs <= 0;
    return (
      <div className="w-full border-l-2 border-[var(--color-success)] bg-[var(--color-card-background)] p-4 text-sm">
        <div className="flex items-center gap-2 font-semibold text-[var(--color-foreground)]">
          <CheckCircleIcon className="h-4 w-4 text-[var(--color-success)]" /> 兑换成功
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {expired ? (
            <span className="inline-flex items-center border border-[var(--color-border)] px-4 py-2 text-sm font-medium text-[var(--color-muted-foreground)] opacity-60">
              直链已过期
            </span>
          ) : (
            <a
              href={directUrl}
              target="_blank"
              rel="noreferrer noopener"
              aria-disabled={downloadStarting}
              onClick={() => {
                // 首字节反馈：点击后立即给出「正在准备下载…」，避免用户误以为没反应而重复点击。
                // 直链是流式回源（网关边下边发），大文件首字节可能需 1~3 秒。
                setDownloadStarting(true);
                // 若用户停留在本页（新标签页打开同样会收到下载），超时后复位按钮态，允许再次触发。
                window.setTimeout(() => setDownloadStarting(false), 8000);
              }}
              className={`inline-flex items-center border border-[var(--color-border)] bg-[var(--color-card-background)] px-4 py-2 text-sm font-medium text-[var(--color-foreground)] no-underline transition-colors hover:border-[var(--color-foreground)] ${
                downloadStarting ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              {downloadStarting ? '正在准备下载…' : '下载文件'}
            </a>
          )}
          <button
            type="button"
            onClick={() => !expired && void copyText(directUrl)}
            disabled={expired}
            className="inline-flex items-center border border-[var(--color-border)] px-3 py-2 text-xs text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            复制链接
          </button>
          {expired && (
            <button
              type="button"
              onClick={resetRedeem}
              className="inline-flex items-center border border-[var(--color-primary)] px-3 py-2 text-xs font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-primary)]/10"
            >
              重新兑换
            </button>
          )}
          {remainingMs !== null && (
            <span className={`font-data text-xs ${expired ? 'text-[var(--color-danger)]' : 'text-[var(--color-muted-foreground)]'}`}>
              {expired ? '直链已过期' : `剩余 ${formatRemaining(remainingMs)}`}
              {maxRequests != null ? ` · 可用 ${maxRequests} 次` : ''}
            </span>
          )}
        </div>
        <p className="mt-2.5 text-xs text-[var(--color-muted-foreground)]">
          直链有时效;推荐使用上方「GitHub 官方下载」或网盘渠道,更稳定。
        </p>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn-hard inline-flex items-center whitespace-nowrap bg-[var(--color-primary)] px-5 py-2 text-sm font-semibold text-[var(--color-primary-foreground)] no-underline"
      >
        高速直链下载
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
          className="w-40 border-2 border-[var(--color-foreground)] bg-[var(--color-background)] px-3 py-2 font-data text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={loading || retryLeft != null}
          className="inline-flex items-center whitespace-nowrap bg-[var(--color-foreground)] px-4 py-2 text-sm font-semibold text-[var(--color-background)] transition-colors hover:opacity-90 disabled:opacity-50"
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
          className="border border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)]"
        >
          取消
        </button>
      </div>
      {error && (
        <p className="text-xs text-[var(--color-danger)]">
          {error}
          {retryLeft != null ? (
            <span className="ml-1 font-data">({retryLeft} 秒后可重试)</span>
          ) : null}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-muted-foreground)]">
        {purchaseUrl ? (
          <>
            <span>没有兑换码？</span>
            <a
              href={purchaseUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="font-semibold text-[var(--color-primary)] no-underline hover:underline"
            >
              前往平台购买 →
            </a>
          </>
        ) : (
          <span>没有兑换码？请使用上方「GitHub 官方下载」或网盘渠道。</span>
        )}
      </div>
    </form>
  );
}
