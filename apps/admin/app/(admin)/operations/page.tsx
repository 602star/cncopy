'use client';
import { useEffect, useState } from 'react';
import { Badge, Button, Card, Input, Tabs, showToast } from '@cncopy/ui';
import { ResourceSelect } from '@/components/ResourceSelect';
import { useSiteDirectory } from '@/lib/use-site-directory';
import { useApi, apiGet, apiPost, apiPatch } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';

const tabs = [
  { key: 'feedback', label: '下载反馈' },
  { key: 'mail', label: '邮件投递' },
  { key: 'search', label: '搜索词' },
];
const filters: Record<string, string[][]> = {
  feedback: [
    ['pending', '待处理'],
    ['repeat', '重复反馈'],
  ],
  mail: [['failed', '失败与退信']],
  search: [['empty', '无结果词']],
};
const states: Record<string, string> = {
  accepted: 'SMTP 已接收',
  failed: '发送失败',
  bounced: '退信停发',
  resumed: '恢复发送',
  queued: '已安排补发',
};
const actionLabels = { bounce: '标记退信并停发', resume: '恢复提醒', retry: '安排补发' };
const date = (s: string) => new Date(s).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
const muted = 'text-sm text-[var(--color-muted-foreground)]';
type Common = { id: number; domain: string; at: string; reason: string };
type Feedback = Common & {
  target: string;
  resolved: string | null;
  reports: number;
  href: string;
  history: { at: string; data: { note?: string; reports: number } }[];
};
type Mail = Common & {
  address: string | null;
  status: string;
  member: number | null;
  latest: number;
  release: number;
  tag: string;
  subscribed: string;
  bounced: string;
  pending: number;
  attempts: number;
  retry: string | null;
};
type Metric = { total: number; converted: number; empty: number };
type Result = { more: boolean } & (
  | { mode: 'feedback'; rows: Feedback[] }
  | { mode: 'mail'; rows: Mail[] }
  | { mode: 'search'; rows: (Metric & { term: string })[]; total: Metric }
);
const percent = (x: Metric) => (x.total ? ((100 * x.converted) / x.total).toFixed(1) + '%' : '—');

export default function Operations() {
  const [mode, setMode] = useState('feedback');
  const [site, setSite] = useState('');
  const [focus, setFocus] = useState('');
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const directory = useSiteDirectory();
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('feedback');
    if (id && /^\d+$/.test(id)) setFocus(id);
  }, []);
  const params = new URLSearchParams({
    mode,
    site: site || '0',
    page: String(page),
    feedback: focus || '0',
    filter,
  });
  const { data, loading, error, reload } = useApi<Result>(
    () => apiGet('/api/operations?' + params),
    [params.toString()],
  );
  function reset() {
    setPage(1);
    setFocus('');
    history.replaceState(null, '', '/operations');
  }
  async function mutate(change: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      await change();
      showToast('已保存', 'success');
    } catch {
      /* api-client 已提示 */
    } finally {
      await reload();
      setBusy(false);
    }
  }
  function mailAction(action: keyof typeof actionLabels, item: Mail) {
    if (
      confirm(
        '确认对 ' + item.domain + ' 的账号 #' + item.member + ' ' + actionLabels[action] + '？',
      )
    )
      void mutate(() => apiPost('/api/operations', { id: item.id, action }));
  }
  return (
    <>
      <PageHeader
        title="反馈与运营"
        description="按站点跟进下载异常、订阅邮件和站内搜索表现。"
        actions={
          <Button variant="secondary" onClick={() => void reload()}>
            刷新
          </Button>
        }
      />
      <Tabs
        items={tabs}
        activeKey={mode}
        onChange={(m) => {
          reset();
          setMode(m);
          setFilter('all');
        }}
      />
      <div className="my-5 flex flex-wrap items-center gap-3">
        <ResourceSelect
          kind="站点"
          ariaLabel="筛选站点"
          placeholder="全部站点"
          value={site}
          onChange={(s) => {
            setSite(s);
            reset();
          }}
          options={directory.options}
        />
        {focus ? (
          <Button size="sm" onClick={reset}>
            返回全部反馈
          </Button>
        ) : (
          <select
            className="rounded border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 text-sm"
            aria-label="筛选记录"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">全部记录</option>
            {filters[mode]?.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        )}
      </div>
      {loading ? (
        <p>正在加载…</p>
      ) : error ? (
        <ErrorState message={error} onRetry={() => void reload()} />
      ) : (
        data && (
          <>
            {data.mode === 'feedback' && (
              <div className="space-y-4">
                {data.rows.map((r) => (
                  <Card key={r.id}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 break-all">
                        <strong>
                          {r.domain} · {r.reason}
                        </strong>{' '}
                        <Badge variant={r.resolved ? 'success' : 'warning'}>
                          {r.resolved ? '已处理' : '待处理'}
                        </Badge>
                        <p className="my-1 text-sm">{r.target}</p>
                        <p className={muted}>
                          {date(r.at)} · 累计 {r.reports} 次{' '}
                          {r.history.length > 0 && !r.resolved ? ' · 处理后再次收到反馈' : ''}
                        </p>
                      </div>
                      <a
                        className="text-sm font-semibold text-[var(--color-primary)]"
                        href={r.href}
                      >
                        定位排查 →
                      </a>
                    </div>
                    {r.history.length > 0 && (
                      <details className="mt-3 text-sm">
                        <summary className="cursor-pointer">处理历史（最近 20 次）</summary>
                        {r.history.map((h, i) => (
                          <p key={i} className="mt-2 break-words">
                            {date(h.at)} · 第 {h.data.reports} 次反馈后 · {h.data.note || '未备注'}
                          </p>
                        ))}
                      </details>
                    )}
                    {!r.resolved && (
                      <form
                        className="mt-4 flex flex-wrap items-end gap-3"
                        onSubmit={(ev) => {
                          ev.preventDefault();
                          const note = new FormData(ev.currentTarget).get('note');
                          void mutate(() =>
                            apiPatch('/api/download-feedback/' + r.id, {
                              reports: r.reports,
                              note,
                            }),
                          );
                        }}
                      >
                        <div className="min-w-0 flex-1">
                          <Input
                            name="note"
                            maxLength={300}
                            placeholder="处理备注（选填）"
                            aria-label="处理备注"
                          />
                        </div>
                        <Button disabled={busy} type="submit">
                          标记已处理
                        </Button>
                      </form>
                    )}
                  </Card>
                ))}
              </div>
            )}
            {data.mode === 'mail' && (
              <Card>
                <p className={muted}>
                  近 30 天及未恢复的退信 · SMTP
                  接收后仍可能退信。补发会在下轮维护时检查订阅状态，只发送最新适用版本。退信停发仅影响版本提醒。
                </p>
                {data.rows.map((r) => {
                  const current = r.member && r.latest === r.id;
                  const pending =
                    current &&
                    r.status === 'failed' &&
                    r.pending === r.release &&
                    r.subscribed &&
                    !r.bounced;
                  return (
                    <div
                      className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-4"
                      key={r.id}
                    >
                      <div>
                        <strong>
                          {r.domain} ·{' '}
                          {r.release
                            ? (r.tag || '版本 #' + r.release) +
                              ' · 账号 #' +
                              r.member +
                              ' ' +
                              r.address
                            : '登录验证码'}
                        </strong>
                        <p className={muted}>
                          {date(r.at)} · {states[r.status]} {r.reason}{' '}
                          {pending && r.retry && r.attempts < 4
                            ? ' · 下次尝试 ' + date(r.retry)
                            : ''}
                        </p>
                      </div>
                      {current ? (
                        <div className="flex flex-wrap gap-2">
                          {pending && r.attempts >= 4 && (
                            <Button
                              disabled={busy}
                              size="sm"
                              onClick={() => mailAction('retry', r)}
                            >
                              安排补发
                            </Button>
                          )}
                          <Button
                            disabled={busy}
                            size="sm"
                            variant="secondary"
                            onClick={() => mailAction(r.bounced ? 'resume' : 'bounce', r)}
                          >
                            {r.bounced ? actionLabels.resume : actionLabels.bounce}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </Card>
            )}
            {data.mode === 'search' && (
              <>
                <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                  {[
                    ['搜索次数', data.total.total],
                    ['无结果', data.total.empty],
                    ['转化次数', data.total.converted],
                    ['转化率', percent(data.total)],
                  ].map(([title, n]) => (
                    <Card key={title}>
                      <p className={muted}>{title}</p>
                      <strong className="text-2xl">{n}</strong>
                    </Card>
                  ))}
                </div>
                <Card>
                  <p className={muted}>
                    近 30 天 · 每次搜索后 30
                    分钟内，本站首次领取直链或跳转外部下载计一次转化，归入最近一次搜索。无结果指软件目录和本站内容均未命中。
                  </p>
                  <div className="overflow-x-auto">
                    <table className="mt-4 w-full text-right text-sm">
                      <thead>
                        <tr>
                          <th className="text-left">关键词</th>
                          <th>搜索</th>
                          <th>无结果</th>
                          <th>转化</th>
                          <th>转化率</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.rows.map((r) => (
                          <tr key={r.term} className="border-t border-[var(--color-border)]">
                            <td className="max-w-60 break-all py-3 text-left">{r.term}</td>
                            <td>{r.total}</td>
                            <td>{r.empty}</td>
                            <td>{r.converted}</td>
                            <td>{percent(r)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </>
            )}
            {!data.rows.length && <p className="py-10 text-center text-sm">当前范围暂无记录</p>}
            {(page > 1 || data.more) && (
              <div className="mt-4 flex items-center justify-end gap-3">
                <Button size="sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
                  上一页
                </Button>
                第 {page} 页
                <Button size="sm" disabled={!data.more} onClick={() => setPage(page + 1)}>
                  下一页
                </Button>
              </div>
            )}
          </>
        )
      )}
    </>
  );
}
