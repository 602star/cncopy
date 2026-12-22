'use client';
import { Button, Card, Pagination, showToast } from '@cncopy/ui';
import { useState, useEffect } from 'react';
import { apiGet, apiPost, useApi } from '@/lib/api-client';
const labels = {
  download: '下载渠道异常',
  missing: '已发布缺包',
  license: '授权到期',
  sync: '同步异常',
  files: '待补包草稿',
  pan: '网盘待处理',
  content: '内容待复核',
};
type Kind = keyof typeof labels;
const links = {
  download: '/releases',
  missing: '/releases',
  license: '/projects',
  sync: '/sync',
  files: '/releases',
  pan: '/pan',
  content: '/content',
};
type Item = {
  kind: Kind;
  project_id: number;
  release_id: number | null;
  name: string;
  domains: string;
  detail: string;
  opened: number;
  owner: string | null;
  tier: string;
};
export type FleetWorkResult = {
  counts: { kind: Kind; n: number }[];
  list: Item[];
  groups: { name: string; n: number }[];
  size: number;
};
const control = 'rounded border border-[var(--color-border)] bg-transparent p-2 text-sm';
export function Work({
  compact = false,
  initialData,
}: {
  compact?: boolean;
  initialData?: FleetWorkResult | null;
}) {
  const [group, choose] = useState(''),
    [kind, filter] = useState(''),
    [page, go] = useState(1);
  useEffect(() => {
    const k = new URLSearchParams(location.search).get('kind');
    if (k && Object.hasOwn(labels, k)) filter(k);
  }, []);
  const [busy, setBusy] = useState(false);
  const { data, reload, error } = useApi<FleetWorkResult>(
    () => apiGet('/api/fleet?' + new URLSearchParams({ group, kind, page: String(page) })),
    [group, kind, page],
    { initialData },
  );
  async function run(body: object) {
    setBusy(true);
    try {
      const result = await apiPost<{ count: number }>('/api/fleet', body);
      showToast('处理 ' + result.count + ' 项', 'success');
      await reload();
    } catch {
      /* 请求错误已提示 */
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    const { list } = await apiGet<FleetWorkResult>(
      '/api/fleet?export=1&' + new URLSearchParams({ group, kind }),
    );
    const file = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = 'work-items.json';
    a.click();
    URL.revokeObjectURL(a.href);
  }
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>正在读取运营待办…</p>;
  const count = (k: string) => data.counts.reduce((n, c) => n + (!k || c.kind === k ? c.n : 0), 0);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">运营待办 · {count('')}</h2>
        {compact ? (
          <a className="text-sm underline" href="/fleet">
            进入批量接入与待办 →
          </a>
        ) : (
          <div className="flex flex-wrap gap-2">
            <select
              className={control}
              aria-label="按分组查看待办"
              value={group}
              onChange={(e) => {
                choose(e.target.value);
                go(1);
              }}
            >
              <option value="">全部项目组</option>
              {data.groups.map((g) => (
                <option key={g.name} value={g.name}>
                  {g.name}（{g.n}）
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="secondary"
              loading={busy}
              onClick={() => void run({ action: 'refresh' })}
            >
              刷新待办
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void download()}>
              导出筛选结果
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => {
                if (confirm('将' + (group || '所有分组') + '中同步失败的项目重新入队？'))
                  void run({ action: 'retry', group });
              }}
            >
              仅重试同步失败项
            </Button>
          </div>
        )}
      </div>
      <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">每个项目的同类问题合并为一项。已发布缺包和待补包草稿分别统计。</p>
      {!compact && group && (
        <div className="my-3 flex flex-wrap items-center gap-3 text-sm">
          整组设置
          {(
            [
              ['priority', '重点'],
              ['normal', '普通'],
              ['low', '低频'],
              ['true', '收录到目录'],
              ['false', '从目录移除'],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              className="underline"
              onClick={() => {
                if (confirm(group + ' 全组应用「' + l + '」？'))
                  void run({
                    action: 'policy',
                    group,
                    ...(v === 'true' || v === 'false' ? { listed: v === 'true' } : { tier: v }),
                  });
              }}
            >
              {l}
            </button>
          ))}
        </div>
      )}
      <div className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7">
        {(Object.keys(labels) as Kind[]).map((k) => (
          <button
            key={k}
            aria-pressed={kind === k}
            className="rounded border border-[var(--color-border)] p-3 text-left text-sm hover:bg-[var(--color-background)] aria-pressed:border-[var(--color-primary)]"
            onClick={() => {
              if (compact) {
                window.location.href = '/fleet?kind=' + k;
                return;
              }
              filter(kind === k ? '' : k);
              go(1);
            }}
          >
            {labels[k]}
            <strong className="block text-xl">{count(k)}</strong>
          </button>
        ))}
      </div>
      {!compact && (
        <>
          {!data.list.length && <p className="text-sm">当前筛选下没有待办。</p>}
          {data.list.map((w) => (
            <div
              key={w.project_id + w.kind}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] py-3 text-sm"
            >
              <div className="min-w-0 flex-1 break-words">
                <strong>
                  {w.name} · {labels[w.kind]}
                </strong>
                <p>{w.detail}</p>
                <p className="text-xs text-[var(--color-muted-foreground)]">
                  {w.domains || '无关联站点'} · 等待{' '}
                  {Math.max(0, Math.floor((Date.now() / 1000 - w.opened) / 60))} 分钟 ·{' '}
                  {w.owner || '未认领'}
                </p>
              </div>
              <button
                className="underline"
                onClick={() => {
                  const owner = prompt('请输入负责人，清空可取消认领', w.owner ?? '');
                  if (owner !== null)
                    void run({
                      action: 'claim',
                      id: w.project_id,
                      kind: w.kind,
                      owner,
                      expected: w.owner,
                    });
                }}
              >
                {w.owner ? '更改负责人' : '认领'}
              </button>
              <a
                className="underline"
                href={
                  (w.kind === 'content' && w.detail.includes('版本待审核')
                    ? '/releases'
                    : links[w.kind]) +
                  '?project_id=' +
                  w.project_id + (w.release_id ? '&release=' + w.release_id : '')
                }
              >
                {w.release_id && (w.kind === 'missing' || w.kind === 'files') ? '去补包 →' : '处理 →'}
              </a>
            </div>
          ))}
          <Pagination current={page} total={count(kind)} pageSize={data.size} onChange={go} />
        </>
      )}
    </Card>
  );
}
