'use client';
import { useState } from 'react';
import { Card } from '@cncopy/ui';
import { apiGet, useApi } from '@/lib/api-client';

type Totals = { rendered: number; viewable: number; clicks: number };
type Row = Totals & {
  campaign: string;
  campaign_id: number;
  site: string;
  slot: string;
  placement_id: number | null;
};
type Report = { rows: Row[]; expiring: { id: number; name: string; end: string }[] };
const metrics = { rendered: '曝光', rate: '可见率', clicks: '点击', ctr: 'CTR' };

export default function Performance() {
  const { data, error, reload } = useApi<Report>(() => apiGet('/api/ad-performance'), []);
  const [mode, setMode] = useState('campaign');
  const [sort, setSort] = useState<keyof typeof metrics>('rendered');
  if (error) return <button onClick={() => void reload()}>加载失败，重试</button>;
  if (!data) return <p>正在加载…</p>;
  const groups = new Map<string, Totals>();
  for (const r of data.rows) {
    const name =
      mode === 'campaign'
        ? r.campaign + ' #' + r.campaign_id
        : r.site +
          ' / ' +
          r.slot +
          (mode === 'placement' ? ' · ' + r.campaign + ' #' + (r.placement_id ?? '—') : '');
    const t = groups.get(name) ?? { rendered: 0, viewable: 0, clicks: 0 };
    t.rendered += r.rendered;
    t.clicks += r.clicks;
    t.viewable += r.viewable;
    groups.set(name, t);
  }
  const rows = Array.from(groups, ([name, t]) => ({
    name,
    ...t,
    rate: t.rendered ? t.viewable / t.rendered : null,
    ctr: t.rendered ? t.clicks / t.rendered : null,
  })).sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
  const percent = (n: number | null) => (n == null ? '—' : (n * 100).toFixed(2) + '%');
  return (
    <Card>
      {data.expiring.length > 0 && (
        <div className="mb-5 border-l-2 border-[var(--color-warning)] pl-3 text-sm">
          <strong>7 天内到期</strong>
          {data.expiring.map((c) => (
            <p key={c.id}>
              {c.name} · {new Date(c.end).toLocaleString('zh-CN')}
            </p>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <h2 className="font-semibold">近 30 天投放排行</h2>
        <select aria-label="对比维度" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="campaign">按活动</option>
          <option value="slot">按站点与广告位</option>
          <option value="placement">按单条投放</option>
        </select>
      </div>
      <p className="my-3 text-xs text-[var(--color-muted-foreground)]">
        可见率 = 可见曝光 / 曝光，CTR = 点击 / 曝光。点击列名按该指标降序排列。
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm tabular-nums">
          <thead>
            <tr>
              <th className="py-3 text-left">名称</th>
              {Object.entries(metrics).map(([key, label]) => (
                <th className="whitespace-nowrap px-2" key={key}>
                  <button onClick={() => setSort(key as keyof typeof metrics)}>
                    {label}
                    {sort === key && ' ↓'}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr className="border-t border-[var(--color-border)]" key={r.name}>
                <td className="py-3 text-left">{r.name}</td>
                <td>{r.rendered}</td>
                <td>{percent(r.rate)}</td>
                <td>{r.clicks}</td>
                <td>{percent(r.ctr)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="py-6 text-center text-sm">暂无广告事件</p>}
    </Card>
  );
}
