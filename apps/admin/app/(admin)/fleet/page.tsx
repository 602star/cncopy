'use client';
import { useEffect, useState } from 'react';
import { Button, Card, showToast } from '@cncopy/ui';
import { apiGet, apiPost, useApi } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';
import { Work } from './Work';
type Item = {
  line: number;
  site_id: number | null;
  state: string;
  input: { domain?: string } | null;
  detail: string;
};
type Batch = {
  batch: string;
  token: string;
  batches: { id: string; time: number }[];
  items: Item[];
  siteStates: { site_id: number; status: string }[];
  rollouts: { site_id: number; state: string; detail: string }[];
};
const example = [
  {
    key: 'example',
    name: '示例软件',
    repo: 'owner/repo',
    domain: 'app.example.cn',
    aliases: ['www.app.example.cn'],
    group: '工具',
    authorization: '请填写授权依据',
    expires: null,
    platforms: ['windows'],
    providers: ['QUARK'],
    mode: 'review',
    tier: 'normal',
    github: true,
    direct: true,
    listed: false,
  },
];
const states: Record<string, string> = {
  create: '新增',
  update: '修改',
  skip: '跳过',
  skipped: '已跳过',
  done: '已完成',
  failed: '失败',
  queued: '排队中',
  conflict: '冲突',
  live: '已上线',
  checking: '检查中',
  rolledback: '已回退',
};
export default function Fleet() {
  const [batch, select] = useState(''),
    [text, edit] = useState(''),
    [busy, working] = useState(false),
    [only, filter] = useState(false),
    [message, report] = useState('');
  const { data, reload, error, loading } = useApi<Batch>(
    () => apiGet('/api/intake?batch=' + batch),
    [batch],
  );
  const rows = data?.items ?? [];
  const failed = rows.filter((r) => ['conflict', 'failed'].includes(r.state));
  const ready = rows.filter((r) => ['create', 'update', 'skip'].includes(r.state));
  const pending = rows.filter((r) => r.state === 'queued');
  const records = new Map(data?.rollouts.map((r) => [r.site_id, r]));
  const drafts = new Set(
    data?.siteStates.filter((s) => s.status === 'DRAFT').map((s) => s.site_id),
  );
  const pendingLaunch = rows.filter(
    (r) => r.state === 'done' && r.site_id && drafts.has(r.site_id) && !records.has(r.site_id),
  );
  useEffect(() => {
    if (!pending.length) return;
    const timer = setInterval(() => void reload(), 1500);
    return () => clearInterval(timer);
  }, [pending.length, reload]);
  async function intake(action: 'confirm' | 'preview', retry = false) {
    working(true);
    report('');
    try {
      const inputs = action === 'preview' ? JSON.parse(text) : undefined;
      const body =
        action === 'confirm'
          ? { action, batch: data?.batch, token: data?.token }
          : { action, inputs, batch: retry ? data?.batch : undefined };
      const result = await apiPost<{ batch: string }>('/api/intake', body);
      select(result.batch);
      filter(false);
      if (result.batch === batch) await reload();
    } catch (e) {
      if (e instanceof SyntaxError) showToast('请输入 JSON 数组', 'error');
    } finally {
      working(false);
    }
  }
  async function launch(action: string, items: Item[]) {
    if (
      !confirm(
        '确认' +
          ({ launch: '启用并检查', verify: '复查', rollback: '回退' }[action] || '处理') +
          '这 ' +
          items.length +
          ' 个站点？',
      )
    )
      return;
    working(true);
    report('');
    try {
      for (const item of items) {
        report('正在处理 ' + item.input?.domain);
        await apiPost('/api/fleet', { action, batch: data?.batch, id: item.site_id });
      }
      report('本轮处理完成，共 ' + items.length + ' 站');
    } catch {
      report('本轮已暂停，请核对失败原因后复查或回退。');
    } finally {
      working(false);
      await reload();
    }
  }
  return (
    <div className="space-y-5">
      <PageHeader
        title="批量接入与待办"
        description="先检查清单并创建草稿。审核内容和安装包后，再分批启用站点。"
      />
      <Work />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">接入清单</h2>
          <a className="text-sm underline" href="/workspace">
            批量运营与 SEO →
          </a>
        </div>
        <p className="my-3 text-sm">
          每批最多 500 行。请粘贴 JSON 数组或选择本地文件。默认人工审核，目录收录需明确开启。
        </p>
        <div className="flex flex-wrap gap-3 text-sm">
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) edit(await f.text());
            }}
          />
          <button className="underline" onClick={() => edit(JSON.stringify(example, null, 2))}>
            填入示例
          </button>
          {data?.batch && (
            <button
              className="underline"
              onClick={() =>
                edit(
                  JSON.stringify(
                    rows.map((r) => r.input),
                    null,
                    2,
                  ),
                )
              }
            >
              载入本批清单修正冲突
            </button>
          )}
        </div>
        <textarea
          className="my-3 w-full rounded border bg-transparent p-3 font-mono text-sm"
          rows={7}
          aria-label="项目接入清单"
          value={text}
          onChange={(e) => edit(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !text.trim()} onClick={() => void intake('preview')}>
            预览新批次
          </Button>
          <Button
            variant="secondary"
            disabled={busy || !failed.length || !text || !!pending.length}
            onClick={() => void intake('preview', true)}
          >
            重新预览未完成行
          </Button>
        </div>
      </Card>
      {error && <p role="alert">{error}</p>}
      {data?.batch && (
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="历史批次"
              className="rounded border bg-transparent p-2 text-sm"
              value={data.batch}
              disabled={busy}
              onChange={(e) => {
                select(e.target.value);
                edit('');
                filter(false);
              }}
            >
              {data.batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {new Date(b.time * 1000).toLocaleString('zh-CN')} · {b.id.slice(0, 8)}
                </option>
              ))}
            </select>
            <span className="text-sm">
              共 {rows.length} 行 · 已处理{' '}
              {rows.length - ready.length - failed.length - pending.length} · 排队 {pending.length}{' '}
              · 冲突或失败 {failed.length}
            </span>
            <button className="text-sm underline" onClick={() => filter(!only)}>
              {only ? '查看全部' : '只看失败与冲突'}
            </button>
            <Button
              size="sm"
              disabled={busy || loading || !ready.length}
              onClick={() => void intake('confirm')}
            >
              确认执行 {ready.length} 行
            </Button>
          </div>
          <div className="mt-4 max-h-[480px] overflow-auto">
            {(only ? failed : rows).map((r) => {
              const record = records.get(r.site_id ?? 0);
              return (
                <div
                  key={r.line}
                  className="flex flex-wrap items-center gap-3 border-t border-[var(--color-border)] py-3 text-sm"
                >
                  <span>#{r.line}</span>
                  <div className="min-w-0 flex-1 break-words">
                    <strong>
                      {String(r.input?.domain ?? '未填写域名')} · {states[r.state]}
                    </strong>
                    <p className="text-xs">{r.detail}</p>
                    {record && (
                      <p>
                        {states[record.state]} · {record.detail}
                      </p>
                    )}
                  </div>
                  {r.site_id && r.state === 'done' && (
                    <>
                      <a className="underline" href={'/content?site_id=' + r.site_id}>
                        内容预览
                      </a>
                      {!record && !drafts.has(r.site_id) ? null : !record ||
                        record.state === 'rolledback' ? (
                        <button disabled={busy} onClick={() => void launch('launch', [r])}>
                          启用并检查
                        </button>
                      ) : (
                        <>
                          <button disabled={busy} onClick={() => void launch('verify', [r])}>
                            复查
                          </button>
                          <button disabled={busy} onClick={() => void launch('rollback', [r])}>
                            回退
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
            待启用 {pendingLaunch.length} 站
            {[10, 50, 200, 500].map((n) => (
              <Button
                key={n}
                variant="secondary"
                size="sm"
                disabled={busy || loading || !pendingLaunch.length || !!pending.length}
                onClick={() => void launch('launch', pendingLaunch.slice(0, n))}
              >
                最多 {n} 站
              </Button>
            ))}
            <span role="status">{message}</span>
          </div>
        </Card>
      )}
    </div>
  );
}
