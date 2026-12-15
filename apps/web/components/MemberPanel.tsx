'use client';

import Link from 'next/link';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

type Code = {
  id: number;
  prefix: string;
  tag: string | null;
  file: string | null;
  scope: string;
  target: number | null;
  used: number;
  max: number;
  expires: string | null;
  enabled: boolean;
};
function fileLink(tag: string, asset?: number | null) {
  return (
    '/download?tag=' +
    encodeURIComponent(tag) +
    (asset ? '&platform=all&arch=all#file-' + asset : '')
  );
}
type Profile = {
  bounced: boolean;
  history: {
    id: number;
    asset: number;
    file: string;
    tag: string;
    at: string;
    free: boolean;
    outcome: string | null;
  }[];
  email: string;
  subscribed: boolean;
  platforms: string[];
  codes: Code[];
};
const Member = createContext<{
  profile: Profile | null;
  refresh: () => void;
  active: boolean;
  updates: boolean;
}>({ updates: false, profile: null, refresh: () => {}, active: false });
const field =
  'min-w-0 w-full border border-[var(--color-border)] bg-[var(--color-background)] px-3 py-2 text-base';
const primary =
  'btn-hard bg-[var(--color-primary)] px-4 py-2 text-sm font-semibold text-[var(--color-primary-foreground)] disabled:opacity-50';
const link =
  'text-sm font-semibold text-[var(--color-primary)] underline-offset-4 hover:underline disabled:opacity-50';
const muted = 'text-sm text-[var(--color-muted-foreground)]';
const box =
  'space-y-4 border border-[var(--color-border)] bg-[var(--color-card-background)] p-5 sm:p-7';

async function post(action: string, data: Record<string, unknown> = {}) {
  const res = await fetch('/api/member', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...data }),
  });
  if (!res.ok) throw new Error((await res.json()).error || '操作失败，请重试。');
}

export function MemberProvider({
  children,
  active,
  signedIn,
  updates = true,
}: {
  children: ReactNode;
  active: boolean;
  signedIn: boolean;
  updates?: boolean;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(!signedIn);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/member', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setProfile((await res.json()).profile);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setReady(true);
    }
  }, []);
  useEffect(() => {
    if (!signedIn) return;
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [signedIn, refresh]);
  return (
    <Member.Provider value={{ active, profile, refresh, updates }}>
      <Status.Provider value={{ ready, failed }}>{children}</Status.Provider>
    </Member.Provider>
  );
}

const Status = createContext({ ready: true, failed: false });
export const useMember = () => useContext(Member);

export function FollowLink() {
  const { active, profile, updates } = useMember();
  if (!active && !profile) return null;
  return (
    <Link href="/account" className={link}>
      {profile?.subscribed
        ? '管理版本提醒与下载码'
        : updates
          ? '订阅新版本 · 绑定下载码 →'
          : '管理下载码 →'}
    </Link>
  );
}

function usable(c: Code) {
  return c.enabled && c.used < c.max && (!c.expires || Date.parse(c.expires) > Date.now());
}

export function BoundDownloads({
  asset,
  release,
  busy,
  claim,
}: {
  asset: number;
  release?: number;
  busy: boolean;
  claim: (code: number) => void;
}) {
  const { profile } = useMember();
  const matching = profile?.codes.filter(
    (c) =>
      usable(c) &&
      (c.scope === 'site' ||
        (c.scope === 'asset' && c.target === asset) ||
        (c.scope === 'release' && c.target === release)),
  );
  if (!matching?.length) return null;
  return (
    <div className="grid gap-2">
      {matching.map((c) => (
        <button
          type="button"
          key={c.id}
          className={primary}
          disabled={busy}
          onClick={() => claim(c.id)}
        >
          {c.prefix}… · 剩 {c.max - c.used} 次 · 使用 1 次
        </button>
      ))}
    </div>
  );
}

export default function MemberPanel({ name }: { name: string }) {
  const { profile, active, refresh, updates } = useMember();
  const { ready, failed } = useContext(Status);
  const [key, setKey] = useState('');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [platforms, setPlatforms] = useState<string[]>([]);
  useEffect(() => {
    setPlatforms(profile?.platforms ?? []);
  }, [profile]);
  const preferences = (
    <fieldset className="flex flex-wrap gap-3 text-sm" disabled={busy}>
      <legend className="mb-2">接收提醒的系统（不选表示全部）</legend>
      {Object.entries({
        windows: 'Windows',
        macos: 'macOS',
        linux: 'Linux',
        android: 'Android',
        other: '其他',
      }).map(([key, label]) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={platforms.includes(key)}
            onChange={(e) =>
              setPlatforms(
                e.target.checked ? [...platforms, key] : platforms.filter((p) => p !== key),
              )
            }
          />{' '}
          {label}
        </label>
      ))}
    </fieldset>
  );
  const [subscribe, setSubscribe] = useState(false);

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const update = () =>
      setKey(new URLSearchParams(location.hash.slice(1)).get('unsubscribe') ?? '');
    update();
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => {
    if (!seconds) return;
    const id = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(id);
  }, [seconds]);

  async function run(action: string, data: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await post(action, data);
      if (action === 'send') setSeconds(60);
      else if (action === 'logout' || action === 'login') {
        if (action === 'logout') {
          try {
            for (const k of Object.keys(sessionStorage)) {
              if (k.startsWith('cncopy:download:') || k.startsWith('cncopy:issue:'))
                sessionStorage.removeItem(k);
            }
          } catch {
            /* 浏览器禁用存储 */
          }
        }
        window.location.replace('/account');
        return;
      } else {
        if (key) {
          history.replaceState(null, '', '/account');
          setKey('');
        }
        setCode('');
        refresh();
      }
      setMessage(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : '连接失败，请稍后重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5 py-10 sm:py-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-bold">
          {key ? '取消版本提醒' : profile ? '我的账号' : '邮箱登录'}
        </h1>
        <Link className={link} href="/download">
          返回下载页 →
        </Link>
      </div>
      {error && (
        <p role="alert" className="border-l-2 border-[var(--color-accent)] px-3 text-sm">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className={link}>
          {message}
        </p>
      )}
      {key ? (
        <section className={box}>
          <p>停止接收 {name} 的稳定版更新邮件？下载码和剩余次数会保留。</p>
          <button
            className={primary}
            disabled={busy}
            onClick={() => run('unsubscribe', { key }, '退订请求已处理。')}
          >
            确认退订
          </button>
        </section>
      ) : !ready ? (
        <p>正在读取账号…</p>
      ) : failed ? (
        <button className={link} onClick={refresh}>
          读取失败，点击重试
        </button>
      ) : profile ? (
        <>
          <section className={box}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="break-all">{profile.email}</strong>
              <button className={link} disabled={busy} onClick={() => run('logout', {}, '')}>
                退出登录
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-4">
              <div>
                <h2 className="font-semibold">{name} · 稳定版提醒</h2>
                <p className={muted}>
                  {profile.bounced
                    ? '邮箱退信，已暂停发送，请联系站点处理。'
                    : updates
                      ? '邮件提供版本页链接，打开不会扣次。'
                      : '本站已暂停发送版本提醒。'}
                </p>
              </div>
              <button
                className={profile.subscribed ? link : primary}
                disabled={busy || ((!updates || profile.bounced) && !profile.subscribed)}
                onClick={() =>
                  run(
                    profile.subscribed ? 'unsubscribe' : 'subscribe',
                    profile.subscribed ? {} : { platforms },
                    profile.subscribed ? '已取消订阅' : '已订阅新版本提醒',
                  )
                }
              >
                {profile.subscribed
                  ? '取消订阅'
                  : updates && !profile.bounced
                    ? '订阅更新'
                    : '暂未开放'}
              </button>
            </div>
            {updates && !profile.bounced && (
              <>
                {preferences}
                {profile.subscribed && (
                  <button
                    className={primary}
                    disabled={busy}
                    onClick={() => run('subscribe', { platforms }, '已更新订阅系统')}
                  >
                    保存系统偏好
                  </button>
                )}
              </>
            )}
          </section>
          <section className={box}>
            <h2 className="font-display text-xl font-bold">我的下载码</h2>
            {profile.codes.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap justify-between gap-2 border-b border-[var(--color-border)] pb-3 text-sm"
              >
                <div>
                  <strong className="font-data">{c.prefix}…</strong> ·{' '}
                  {c.scope === 'site'
                    ? '本站全部版本'
                    : c.tag
                      ? [c.tag, c.file].filter(Boolean).join(' · ')
                      : '版本或文件已下架'}
                  {usable(c) && (c.scope === 'site' || c.tag) && (
                    <a
                      className={link + ' ml-3'}
                      href={c.tag ? fileLink(c.tag, c.file ? c.target : null) : '/download'}
                    >
                      去下载 →
                    </a>
                  )}
                  <p className={muted}>
                    {c.expires ? new Date(c.expires).toLocaleString('zh-CN') + ' 到期' : '长期有效'}
                  </p>
                </div>
                <span>{usable(c) ? '剩余 ' + (c.max - c.used) + ' 次' : '已用完或失效'}</span>
              </div>
            ))}
            <p className={muted}>
              仅绑定本站个人次数码。绑定不扣次，之后只能用此账号领取，暂不支持自行换绑。请勿输入共享码。
            </p>
            <form
              className="flex flex-wrap gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run('bind', { code }, '绑定成功，可在下载页使用。');
              }}
            >
              <label className="min-w-0 flex-1 basis-48">
                <span className="sr-only">个人下载码</span>
                <input
                  className={field}
                  required
                  maxLength={128}
                  autoComplete="off"
                  placeholder="输入个人下载码"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
              <button className={primary} disabled={busy || !code.trim()}>
                确认绑定
              </button>
            </form>
          </section>
          <section className={box}>
            <h2 className="font-display text-xl font-bold">下载记录</h2>
            <p className={muted}>
              最近 20 次登录后领取的直链，仅显示仍公开的文件。点击文件可回到下载页，不会自动扣次。
            </p>
            {!profile.history.length && <p className={muted}>暂无记录</p>}
            {profile.history.map((h) => (
              <div key={h.id} className="border-t border-[var(--color-border)] pt-3">
                <a href={fileLink(h.tag, h.asset)} className={link + ' break-all'}>
                  {h.tag} · {h.file}
                </a>
                <p className={muted}>
                  {new Date(h.at).toLocaleString('zh-CN')} · {h.free ? '免费' : '兑换码'} ·{' '}
                  {!h.outcome
                    ? '已领取'
                    : h.outcome === 'success'
                      ? '最近请求成功'
                      : '最近请求未完成'}
                </p>
              </div>
            ))}
          </section>
        </>
      ) : !active ? (
        <section className={box}>本站暂未开放邮箱登录。你仍可使用游客下载。</section>
      ) : (
        <form
          className={box}
          onSubmit={(e) => {
            e.preventDefault();
            void run('login', { email, pin, subscribe, platforms }, '');
          }}
        >
          <p className={muted}>首次验证将创建本站账号。游客也可直接下载。</p>
          <label className="block space-y-2">
            <span>邮箱地址</span>
            <input
              type="email"
              required
              maxLength={254}
              autoComplete="email"
              className={field}
              value={email}
              placeholder="you@example.com"
              onChange={(e) => {
                setEmail(e.target.value);
                setPin('');
              }}
            />
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="min-w-0 flex-1 basis-32">
              <span className="sr-only">六位验证码</span>
              <input
                required
                className={field}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="六位验证码"
                value={pin}
                maxLength={6}
                onChange={(e) => setPin(e.target.value)}
              />
            </label>
            <button
              type="button"
              className={link}
              disabled={!email.trim() || busy || seconds > 0}
              onClick={() => run('send', { email }, '验证码已发出，10 分钟内有效。')}
            >
              {seconds ? seconds + ' 秒后重发' : '获取验证码'}
            </button>
          </div>
          {updates && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={subscribe}
                onChange={(e) => setSubscribe(e.target.checked)}
              />
              同时订阅 {name} 的稳定版提醒，可随时退订
            </label>
          )}
          {updates && subscribe && preferences}
          <button className={primary} disabled={busy || pin.length !== 6}>
            验证并登录
          </button>
        </form>
      )}
    </div>
  );
}
