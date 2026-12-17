'use client';

import { useState } from 'react';
import { reasons, codeRequest } from '@/lib/feedback';
import TurnstileWidget from './TurnstileWidget';

export default function DownloadFeedback({
  pan,
  tag,
  siteKey,
  assets = [],
  codeAsset,
}: {
  codeAsset?: { id: number; name: string };
  pan?: number;
  tag?: string;
  siteKey?: string;
  assets?: { id: number; name: string }[];
}) {
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');
  const [reset, setReset] = useState(0);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/download-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pan,
          tag,
          asset: codeAsset?.id ?? (Number(form.get('asset')) || undefined),
          reason: codeAsset ? codeRequest : form.get('reason'),
          token,
        }),
      });
      if (res.ok) setSent(true);
      else setError(res.status === 429 ? '反馈过于频繁，请稍后再试' : '提交失败，请刷新后重试');
    } catch {
      setError('网络异常，请稍后再试');
    } finally {
      setBusy(false);
      setToken('');
      setReset((n) => n + 1);
    }
  }
  if (sent)
    return (
      <p role="status" className="py-2 text-sm">
        {codeAsset
          ? '已通知站点补充兑换码获取说明，请稍后回到此页查看。'
          : '已收到反馈，感谢告知。'}
      </p>
    );
  return (
    <div className="my-2 text-sm">
      <button
        type="button"
        aria-expanded={opened}
        className="text-[var(--color-muted-foreground)] underline underline-offset-4"
        onClick={() => {
          setOpened(!opened);
          setToken('');
        }}
      >
        {opened
          ? '收起反馈'
          : codeAsset
            ? '没有兑换码？向站点求助'
            : pan
              ? '反馈网盘异常'
              : '反馈下载异常'}
      </button>
      {opened && (
        <form
          onSubmit={submit}
          className="mt-3 grid max-w-sm gap-3 border border-[var(--color-border)] p-3"
        >
          {!!assets.length && (
            <select name="asset" aria-label="异常文件" className="min-w-0">
              <option value="">当前版本（所有文件）</option>
              {assets.map((a) => (
                <option value={a.id} key={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
          {codeAsset ? (
            <div className="break-all">
              <p>请站点管理员补充兑换码获取说明</p>
              <p>
                {tag} · {codeAsset.name}
              </p>
              <p>仅提交版本和文件信息，不会发送你的兑换码。</p>
            </div>
          ) : (
            <select
              aria-label="异常类型"
              name="reason"
              defaultValue={pan ? reasons[0] : '下载异常'}
            >
              {reasons
                .filter((r) => r !== codeRequest && (pan || r !== '提取码错误'))
                .map((r) => (
                  <option key={r}>{r}</option>
                ))}
            </select>
          )}
          {siteKey && (
            <TurnstileWidget
              siteKey={siteKey}
              resetKey={reset}
              onToken={setToken}
              onExpire={() => setToken('')}
            />
          )}
          {error && <p role="alert">{error}</p>}
          <button
            disabled={busy || (!!siteKey && !token)}
            className="bg-[var(--color-primary)] px-4 py-2 text-[var(--color-primary-foreground)] disabled:opacity-50"
          >
            {busy ? '提交中…' : codeAsset ? '提交求助' : '提交反馈'}
          </button>
        </form>
      )}
    </div>
  );
}
