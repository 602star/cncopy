'use client';

import DownloadFeedback from './DownloadFeedback';
import { BoundDownloads, FollowLink, useMember } from './MemberPanel';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PublicFreeDirectConfig } from '@cncopy/services';
import { showToast } from '@cncopy/ui';
import { getBrowserFingerprint } from '../lib/fingerprint';
import { readDownloadSession, storeDownloadSession, issuanceKey, clearIssuanceKeys } from '../lib/download-session';
import DownloadFallback, { type TransferStatus } from './DownloadFallback';
import TurnstileWidget from './TurnstileWidget';
import { CheckCircleIcon } from './icons';

export type DownloadSupport = { tag:string; email?:string; siteKey?:string };
interface RedeemDownloadProps {
  support?: DownloadSupport;
  fileName?: string;
  hasPan?: boolean;
  hasOfficial?: boolean;
  releaseId?: number;
  assetId: number;
  sourceRef?: string;
  /** 兑换码下载直链 origin(含协议),由服务端按 Host 解析,本地开发指向本地 gateway。 */
  downloadOrigin: string;
  /** 兑换码购买入口(外部平台),非空时在「无兑换码」态展示「去购买」引导。 */
  purchaseUrl?: string;
  /** 可选：访客免费高速直链公开配置（后台开启时生效）。 */
  freeDirect?: PublicFreeDirectConfig;
}

/** 错误码 → 友好中文(不泄露内部实现,§24)。 */
const ERROR_MESSAGES: Record<string, string> = {
  REDEEM_INVALID: '兑换码无效',
  REDEEM_EXPIRED: '兑换码已过期',
  REDEEM_LIMIT_REACHED: '该兑换码使用次数已用尽',
  REDEEM_SCOPE_MISMATCH: '该兑换码不适用于此文件',
  RATE_LIMITED: '操作过于频繁,请稍后再试',
  ASSET_NOT_FOUND: '下载文件不存在',
  UPSTREAM_UNAVAILABLE: '下载服务暂时不可用,请稍后再试',
  INVALID_ARGUMENT: '提交内容不合法',
  FREE_DIRECT_DISABLED: '免费高速直链暂未开启',
  FREE_DIRECT_QUOTA_EXCEEDED: '本周期免费高速直链次数已用完',
  FREE_DIRECT_FILE_TOO_LARGE: '该文件超过免费高速直链体积限制，请使用兑换码',
  ISSUANCE_EXPIRED: '上次领取的链接已过期，请点击重新获取；新领取可能消耗次数',
  IDEMPOTENCY_CONFLICT: '领取信息已变化，请重新获取链接',
  TURNSTILE_FAILED: '人机验证未通过，请重试',
};

function formatRemaining(ms: number): string {
  if (ms <= 0) return '已过期';
  const total = Math.ceil(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m > 0) return `${m} 分 ${s} 秒`;
  return `${s} 秒`;
}

function formatWindowLabel(days: number): string {
  if (days === 7) return '每周';
  if (days === 30) return '每月';
  return `每 ${days} 天`;
}

function formatUnlockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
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
 * - 后台开启「访客免费高速直链」时，支持一键免费领取（每 N 天 M 次，结合真实 IP + Cookie + FingerprintJS + 可选 Turnstile）。
 * - 同时支持输入兑换码 → POST /api/redeem 拿 ticket → 展示直链 + 复制 + 有效期倒计时。
 */
export default function RedeemDownload({
  support, fileName,
  hasPan = false,
  hasOfficial = false,
  releaseId,
  assetId,
  sourceRef,
  downloadOrigin,
  purchaseUrl,
  freeDirect,
}: RedeemDownloadProps) {
  const member = useMember();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [freeLoading, setFreeLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const [ticketSource, setTicketSource] = useState<'redeem' | 'free'>('redeem');
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [maxRequests, setMaxRequests] = useState<number | null>(null);
  const [freeQuotaInfo, setFreeQuotaInfo] = useState<{
    remaining: number;
    limit: number;
    windowDays: number;
  } | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  // 被限流时后端返回的「重试等待秒数」：用于展示可操作文案 + 自动重试倒计时。
  const [retryAfter, setRetryAfter] = useState<number | null>(null);
  // 直链「下载文件」点击后的首字节反馈态：覆盖「新标签页打开 → 网关回源 → 首个字节」这段无反馈等待。
  const [downloadStarting, setDownloadStarting] = useState(false);
  const [transfer, setTransfer] = useState<TransferStatus | null>(null);
  const [ticketInvalid, setTicketInvalid] = useState<string | null>(null);
  const [restoreNonce, setRestoreNonce] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [polling, setPolling] = useState(false);
  const [pollSince, setPollSince] = useState(0);
  const lastAttempt = useRef<string | null>(null);
  const clickedDownload = useRef(false);
  const pollBaseline = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function checkStatus(value: string) {
    const res = await fetch('/api/download/status', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: value, asset_id: assetId }), cache: 'no-store', signal: AbortSignal.timeout(8000) });
    const status = await res.json();
    if (!res.ok) throw new Error(status.error ?? 'STATUS_UNAVAILABLE');
    return status as TransferStatus & { valid: boolean; reason: string | null; expires_at: string; remaining_requests: number;
      state: string; outcome: string | null; is_range: boolean; attempt_id: string | null; attempt_updated_at: string | null };
  }
  useEffect(() => {
    let active = true;
    const saved = readDownloadSession(assetId);
    if (!saved) return;
    setRestoring(true);
    checkStatus(saved.ticket)
      .then((status) => {
        if (!active) return;
        if (!status.valid) {
          storeDownloadSession(assetId, null);
          clearIssuanceKeys(assetId);
          return;
        }
        setTicket(saved.ticket);
        setTicketSource(saved.source);
        setExpiresAt(status.expires_at);
        setMaxRequests(status.remaining_requests);
        setTransfer(status);
        setOpen(true);
        lastAttempt.current = status.attempt_id;
        pollBaseline.current = null;
        if (['preparing', 'transferring', 'settling'].includes(status.state)) {
          setDownloadStarting(true);
          setPolling(true);
          setPollSince(Date.now());
        }
      })
      .catch(() => {
        if (active) {
          setError('暂时无法恢复下载链接，请稍后重试');
          setOpen(true);
        }
      })
      .finally(() => {
        if (active) setRestoring(false);
      });
    return () => {
      active = false;
    };
  }, [assetId, restoreNonce]);
  useEffect(() => {
    if (ticket && expiresAt)
      storeDownloadSession(assetId, { ticket, expiresAt, source: ticketSource });
  }, [assetId, ticket, expiresAt, ticketSource]);
  useEffect(() => {
    if (!ticket || !polling) return;
    let active = true;
    let running = false;
    async function poll() {
      if (!active || running || document.hidden) return;
      running = true;
      try {
        const status = await checkStatus(ticket!);
        if (!active) return;
        setMaxRequests(status.remaining_requests);
        setTicketInvalid(status.valid ? null : status.reason);
        const freshAttempt =
          status.attempt_id !== pollBaseline.current &&
          status.attempt_updated_at &&
          Date.parse(status.attempt_updated_at) >= pollSince - 1000;
        if (
          !status.valid ||
          status.pending_requests ||
          (status.pending_requests === 0 && !clickedDownload.current)
        ) {
          setTransfer({ ...status, freshClick: clickedDownload.current });
          lastAttempt.current = status.attempt_id;
          if (
            !status.valid ||
            (!status.pending_requests && !['preparing', 'transferring'].includes(status.state))
          ) {
            clickedDownload.current = false;
            setPolling(false);
            setDownloadStarting(false);
          }
          return;
        }
        if (freshAttempt) {
          setTransfer({ ...status, freshClick: clickedDownload.current });
          lastAttempt.current = status.attempt_id;
        }
        if (freshAttempt && ['ended', 'failed', 'unknown'].includes(status.state)) {
          clickedDownload.current = false;
          setPolling(false);
          setDownloadStarting(false);
        } else if (Date.now() - pollSince > 20000 && (!freshAttempt || status.state === 'ready')) {
          setTransfer({ state: 'unknown', outcome: null, is_range: false });
          setDownloadStarting(false);
          setPolling(false);
        }
      } catch {
        if (active && Date.now() - pollSince > 30000 && !transfer?.pending_requests) {
          setTransfer({ state: 'unknown', outcome: null, is_range: false });
          setDownloadStarting(false);
          setPolling(false);
        }
      } finally {
        running = false;
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 3000);
    const visible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [ticket, polling, pollSince, transfer?.pending_requests]);

  const directUrl = ticket ? `${downloadOrigin}/d/${ticket}` : null;
  const freeEnabled = Boolean(freeDirect?.enabled);
  const needTurnstile = Boolean(
    freeEnabled && freeDirect?.turnstileEnabled && freeDirect?.turnstileSiteKey,
  );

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

  async function submitRedeem(e?: React.FormEvent, bound?: number) {
    e?.preventDefault();
    const trimmed = code.trim();
    if (!bound && !trimmed) {
      setError('请输入兑换码');
      return;
    }
    setLoading(true);
    setError(null);
    setTicket(null);
    setExpiresAt(null);
    setMaxRequests(null);
    setFreeQuotaInfo(null);
    setRetryAfter(null);
    try {
      const res = await fetch('/api/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': await issuanceKey(assetId, bound ? 'bound' : 'redeem', bound ? String(bound) : trimmed) },
        body: JSON.stringify({ asset_id: assetId, code: bound ? undefined : trimmed, bound_code_id: bound, ref: sourceRef }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ticket) {
        if (member.profile) member.refresh();
        setTicketSource('redeem');
        if (!mounted.current) return;
        setTicket(data.ticket);
        setTicketInvalid(null); setTransfer(null); setPolling(false);
        if (typeof data.expires_at === 'string') setExpiresAt(data.expires_at);
        if (typeof data.max_requests === 'number') setMaxRequests(data.max_requests);
      } else {
        const errCode = data?.error ?? 'UNKNOWN';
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

  async function claimFreeDirect() {
    if (needTurnstile && !turnstileToken) {
      setError('请先完成人机验证');
      return;
    }
    setFreeLoading(true);
    setError(null);
    setTicket(null);
    setExpiresAt(null);
    setMaxRequests(null);
    setFreeQuotaInfo(null);
    setRetryAfter(null);
    try {
      const fp = await getBrowserFingerprint();
      const res = await fetch('/api/free-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': await issuanceKey(assetId, 'free') },
        body: JSON.stringify({
          asset_id: assetId,
          ref: sourceRef,
          ...(fp ? { fp } : {}),
          ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ticket) {
        setTicketSource('free');
        if (!mounted.current) return;
        setTicket(data.ticket);
        setTicketInvalid(null); setTransfer(null); setPolling(false);
        if (typeof data.expires_at === 'string') setExpiresAt(data.expires_at);
        if (typeof data.max_requests === 'number') setMaxRequests(data.max_requests);
        if (
          typeof data.remaining === 'number' &&
          typeof data.limit === 'number' &&
          typeof data.window_days === 'number'
        ) {
          setFreeQuotaInfo({
            remaining: data.remaining,
            limit: data.limit,
            windowDays: data.window_days,
          });
        }
      } else {
        const errCode = data?.error ?? 'UNKNOWN';
        if (errCode === 'RATE_LIMITED' && typeof data?.retry_after_seconds === 'number') {
          setRetryAfter(Math.max(1, Math.ceil(data.retry_after_seconds)));
        }
        if (errCode === 'TURNSTILE_FAILED') {
          setTurnstileToken(null);
          setTurnstileResetKey((k) => k + 1);
        }
        if (errCode === 'FREE_DIRECT_QUOTA_EXCEEDED') {
          const days = typeof data?.window_days === 'number' ? data.window_days : (freeDirect?.windowDays ?? 7);
          const lim = typeof data?.limit === 'number' ? data.limit : (freeDirect?.maxUses ?? 1);
          const nextStr = typeof data?.next_available_at === 'string' ? formatUnlockTime(data.next_available_at) : '';
          setFreeExhaustedNext(nextStr || `${formatWindowLabel(days)}后`);
          setError(
            `${formatWindowLabel(days)}免费额度已用完（限 ${lim} 次）${nextStr ? `，下次恢复：${nextStr}` : ''}`,
          );
        } else if (errCode === 'FREE_DIRECT_FILE_TOO_LARGE' && typeof data?.max_file_mb === 'number') {
          setFreeExhaustedNext('仅限小文件免费试用');
          setError(`该文件超过免费直链限制（最大 ${data.max_file_mb} MB），请使用兑换码`);
        } else {
          setError(ERROR_MESSAGES[errCode] ?? '领取失败,请稍后再试');
        }
      }
    } catch {
      setError('网络错误,请稍后再试');
    } finally {
      setFreeLoading(false);
    }
  }

  const [freeExhaustedNext, setFreeExhaustedNext] = useState<string | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectInfo, setInspectInfo] = useState<string | null>(null);

  async function inspectCode() {
    const trimmed = code.trim();
    if (!trimmed) {
      setError('请先输入兑换码再查余量');
      return;
    }
    setInspectLoading(true);
    setError(null);
    setInspectInfo(null);
    try {
      const res = await fetch('/api/redeem/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: trimmed, asset_id: assetId }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data) {
        const remain =
          data.remaining_uses === null ? '不限次' : `剩余 ${data.remaining_uses}/${data.max_uses} 次`;
        const exp = data.expires_at ? ` · 有效期至 ${String(data.expires_at).slice(0, 10)}` : ' · 永久有效';
        const statusText = !data.enabled ? '（已禁用）' : !data.in_window ? '（不在有效期内）'
          : data.remaining_uses === 0 ? '（次数已用完）'
          : data.applicable === false ? '（不适用于此文件）'
          : data.applicable === true ? '（适用于此文件）' : '';
        setInspectInfo(`兑换码 ${data.code_prefix}…：${remain}${exp} ${statusText}`);
      } else if (res.status === 404) {
        setError('未找到该兑换码，请检查输入是否正确');
      } else if (res.status === 429) {
        setError('查询过于频繁，请稍后再试');
      } else {
        setError('兑换码格式不正确');
      }
    } catch {
      setError('网络错误,请稍后再试');
    } finally {
      setInspectLoading(false);
    }
  }

  // 直链过期后允许重新领取/兑换，回到表单态（无需刷新整页）。
  function resetRedeem() {
    storeDownloadSession(assetId, null); clearIssuanceKeys(assetId);
    setTicketInvalid(null); setTransfer(null); setPolling(false); setDownloadStarting(false);
    setTicket(null);
    setExpiresAt(null);
    setMaxRequests(null);
    setFreeQuotaInfo(null);
    setCode('');
    setError(null);
    setTurnstileToken(null);
    setTurnstileResetKey((k) => k + 1);
  }

  if (ticket && directUrl) {
    const expired = (remainingMs !== null && remainingMs <= 0) || ticketInvalid !== null;
    return (
      <div className="w-full border-l-2 border-[var(--color-success)] bg-[var(--color-card-background)] p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2 font-semibold text-[var(--color-foreground)]">
          <CheckCircleIcon className="h-4 w-4 text-[var(--color-success)]" />
          <span>{ticketSource === 'free' ? '免费高速直链已生成' : '兑换成功'}</span>
          {freeQuotaInfo ? (
            <span className="font-data text-xs font-normal text-[var(--color-muted-foreground)]">
              （{formatWindowLabel(freeQuotaInfo.windowDays)}剩余 {freeQuotaInfo.remaining}/
              {freeQuotaInfo.limit} 次）
            </span>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!expired && transfer?.pending_requests && maxRequests === 0 ? (
            <span className="px-4 py-2 text-sm">
              {transfer.state === 'settling'
                ? '额度结算中…'
                : transfer.state === 'transferring'
                  ? '正在传输…'
                  : '正在准备下载…'}
            </span>
          ) : expired ? (
            <span className="inline-flex items-center border border-[var(--color-border)] px-4 py-2 text-sm font-medium text-[var(--color-muted-foreground)] opacity-60">
              {ticketInvalid === 'TICKET_EXHAUSTED'
                ? '链接请求次数已用完'
                : ticketInvalid
                  ? '链接已不可用'
                  : '直链已过期'}
            </span>
          ) : (
            <a
              href={directUrl}
              target="_blank"
              rel="noreferrer noopener"
              aria-disabled={downloadStarting}
              onClick={(event) => {
                if (downloadStarting || maxRequests === 0) {
                  event.preventDefault();
                  return;
                }
                clickedDownload.current = true;
                pollBaseline.current = lastAttempt.current;
                setDownloadStarting(true);
                setPollSince(Date.now());
                setPolling(true);
                setTransfer({ state: 'preparing', outcome: null, is_range: false });
              }}
              className={`inline-flex items-center border border-[var(--color-border)] bg-[var(--color-card-background)] px-4 py-2 text-sm font-medium text-[var(--color-foreground)] no-underline transition-colors hover:border-[var(--color-foreground)] ${
                downloadStarting ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              {downloadStarting
                ? transfer?.state === 'transferring'
                  ? '正在传输…'
                  : '正在准备下载…'
                : transfer?.state === 'failed'
                  ? '重试此链接'
                  : '下载文件'}
            </a>
          )}
          <button
            type="button"
            onClick={() => !expired && void copyText(directUrl)}
            disabled={expired || maxRequests === 0}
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
              重新获取
            </button>
          )}
          {remainingMs !== null && (
            <span
              className={`font-data text-xs ${expired ? 'text-[var(--color-danger)]' : 'text-[var(--color-muted-foreground)]'}`}
            >
              {expired
                ? ticketInvalid === 'TICKET_EXHAUSTED'
                  ? '请求次数已用完'
                  : '链接已失效'
                : `剩余 ${formatRemaining(remainingMs)}`}
              {transfer?.pending_requests && maxRequests === 0
                ? ' · 最后一次额度已预占'
                : maxRequests != null
                  ? ` · 剩余 ${maxRequests} 次请求`
                  : ''}
            </span>
          )}
        </div>
        {transfer && (
          <p role="status" className="mt-3 text-xs">
            {transfer.state === 'settling'
              ? '正在结算本次下载额度，请稍候，无需重新领取'
              : transfer.state === 'preparing'
                ? '正在准备文件，请稍候…'
                : transfer.state === 'transferring'
                  ? '文件正在传输，请查看浏览器下载列表'
                  : transfer.state === 'ended'
                    ? transfer.is_range
                      ? '本次分段传输已结束，请查看下载器中的文件状态'
                      : '服务端本次传输已结束，请查看浏览器下载列表'
                    : transfer.state === 'failed'
                      ? transfer.refunded
                        ? '下载未完成，本次额度已返还，可重试此链接'
                        : downloadFailureMessage(transfer.outcome)
                      : transfer.state === 'unknown'
                        ? '暂时无法确认传输状态，请查看浏览器下载列表；也可重试或使用备用渠道'
                        : '下载链接已就绪'}
          </p>
        )}
        {transfer && (transfer.state === 'failed' || transfer.state === 'unknown') && (
          <DownloadFallback key={transfer.attempt_id} transfer={transfer} sourceRef={sourceRef} />
        )}
        <p className="mt-2.5 text-xs text-[var(--color-muted-foreground)]">
          重试此链接不会重新领取额度，下载请求仍计入链接的可用次数。重新获取可能消耗一次领取额度。
        </p>
        {transfer?.state === 'ended' && !transfer.is_range &&
          <a className="mt-2 inline-block text-sm underline" href="/install">查看安装指南 →</a>}
        <FollowLink />
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        disabled={restoring}
        onClick={() => setOpen(true)}
        className="btn-hard inline-flex items-center whitespace-nowrap bg-[var(--color-primary)] px-5 py-2 text-sm font-semibold text-[var(--color-primary-foreground)] no-underline"
      >
        {restoring ? '正在恢复下载链接…' : '高速直链下载'}
        {!restoring && !freeEnabled && <span aria-hidden="true" className="ml-2 text-xs">需兑换码</span>}
      </button>
    );
  }

  return (
    <div className="flex w-full flex-col gap-2.5 sm:w-auto">
      {freeEnabled && freeDirect ? (
        <div className="flex flex-col gap-2 border-l-2 border-[var(--color-primary)] bg-[var(--color-card-background)] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={freeLoading || loading || retryLeft != null || (needTurnstile && !turnstileToken)}
              onClick={() => void claimFreeDirect()}
              className="btn-hard inline-flex items-center whitespace-nowrap bg-[var(--color-primary)] px-4 py-1.5 text-xs font-semibold text-[var(--color-primary-foreground)] disabled:opacity-50"
            >
              {freeLoading
                ? '正在获取直链…'
                : `免费试用高速直链（${formatWindowLabel(freeDirect.windowDays)} ${freeDirect.maxUses} 次）`}
            </button>
            {freeDirect.maxFileMb > 0 ? (
              <span className="text-xs text-[var(--color-muted-foreground)]">
                限 {freeDirect.maxFileMb} MB 以内
              </span>
            ) : null}
          </div>
          {needTurnstile ? (
            <TurnstileWidget
              siteKey={freeDirect.turnstileSiteKey}
              resetKey={turnstileResetKey}
              onToken={(t) => {
                setTurnstileToken(t);
                setError(null);
              }}
              onExpire={() => setTurnstileToken(null)}
            />
          ) : null}
        </div>
      ) : null}

      <BoundDownloads asset={assetId} release={releaseId}
        busy={loading || freeLoading || inspectLoading || retryLeft != null}
        claim={id => void submitRedeem(undefined, id)} />
      <form onSubmit={e => void submitRedeem(e)} className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <input
            disabled={inspectLoading || loading}
            value={code}
            onChange={(e) => { setCode(e.target.value); setInspectInfo(null); setError(null); }}
            placeholder={freeEnabled ? '或输入兑换码' : '输入兑换码'}
            autoFocus={!freeEnabled}
            className="min-w-0 w-full sm:w-40 border-2 border-[var(--color-foreground)] bg-[var(--color-background)] px-3 py-2 font-data text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || freeLoading || inspectLoading || retryLeft != null}
            className="inline-flex items-center whitespace-nowrap bg-[var(--color-foreground)] px-4 py-2 text-sm font-semibold text-[var(--color-background)] transition-colors hover:opacity-90 disabled:opacity-50"
          >
            {loading ? '兑换中…' : '兑换'}
          </button>
          <button
            type="button"
            disabled={loading || freeLoading || inspectLoading}
            onClick={() => void inspectCode()}
            className="inline-flex items-center whitespace-nowrap border border-[var(--color-border)] px-3 py-2 text-xs text-[var(--color-foreground)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-primary)] disabled:opacity-50"
          >
            {inspectLoading ? '查询中…' : '查余量'}
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setError(null);
              setInspectInfo(null);
              setFreeExhaustedNext(null);
              setCode('');
            }}
            className="border border-[var(--color-border)] px-3 py-2 text-sm text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)]"
          >
            取消
          </button>
        </div>
        {inspectInfo ? (
          <p className="border-l-2 border-[var(--color-primary)] bg-[var(--color-card-background)] px-2.5 py-1.5 text-xs text-[var(--color-foreground)]">
            {inspectInfo}
          </p>
        ) : null}
        {freeExhaustedNext ? (
          <div className="border border-[var(--color-primary)] bg-[var(--color-primary)]/5 p-3 text-xs">
            <p className="font-semibold text-[var(--color-foreground)]">
              免费高速体验已达上限（{freeExhaustedNext}）
            </p>
            <p className="mt-1 text-[var(--color-muted-foreground)]">
              可使用兑换码继续下载。
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {purchaseUrl ? (
                <a
                  href={purchaseUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center bg-[var(--color-primary)] px-3 py-1 font-semibold text-[var(--color-primary-foreground)] no-underline hover:opacity-90"
                >
                  购买兑换码继续高速 →
                </a>
              ) : null}
              {hasPan && <a href="#pan-downloads" className="underline">去网盘查看</a>}
            </div>
          </div>
        ) : null}
        {error && (
          <p className="text-xs text-[var(--color-danger)]">
            {error}
            {error.includes('恢复下载') && <button type="button" className="ml-2 underline" onClick={() => { setError(null); setRestoreNonce(n => n + 1); }}>重试恢复</button>}
            {(error.includes('上次领取') || error.includes('领取信息已变化')) && <button type="button" className="ml-2 underline" onClick={resetRedeem}>重新获取（可能消耗次数）</button>}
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
            <>
              {hasOfficial && <span>无需兑换码可选择本文件的 GitHub 官方下载。</span>}
              {hasPan && !freeExhaustedNext && <a className="underline" href="#pan-downloads">查看网盘渠道和版本</a>}
              {support?.email && <a className="underline break-all" href={'mailto:' + support.email + '?subject=' + encodeURIComponent('咨询兑换码 · ' + support.tag + ' · ' + fileName)}>没有兑换码？联系 {support.email}</a>}
            </>
          )}
        </div>
      </form>
      {!purchaseUrl && !support?.email && support && fileName && (
        <DownloadFeedback tag={support.tag} siteKey={support.siteKey} codeAsset={{ id:assetId, name:fileName }} />
      )}
    </div>
  );
}


function downloadFailureMessage(outcome: string | null): string {
  switch (outcome) {
    case 'CLIENT_ABORT': return '传输已中断，可重试现有链接或使用下载器续传';
    case 'UPSTREAM_ERROR': return '文件来源暂时不可用，可稍后重试或切换备用渠道';
    case 'DIGEST_FAIL': return '文件完整性校验未通过，请反馈下载异常';
    case 'WAITER_TIMEOUT': return '准备文件超时，可重试现有链接';
    case 'DRAINING': case 'TOO_MANY_REQUESTS': return '下载服务繁忙，请稍后重试现有链接';
    default: return '本次下载请求失败，可重试现有链接或使用备用渠道';
  }
}
