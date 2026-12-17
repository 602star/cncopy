'use client';
import { useState } from 'react';
import { Button, Input, Select, showToast } from '@cncopy/ui';
import { apiGet, apiPatch, apiPut, useApi } from '@/lib/api-client';
type Rule = { project_id: number; mode: string; hours: number; platforms?: string[] };
export function PublicationRule({ id }: { id: number }) {
  const { data, error } = useApi(() => apiGet<Rule[]>('/api/publication'));
  if (!data) return <p>{error}</p>;
  return (
    <RuleForm
      initial={data.find((r) => r.project_id === id) ?? { project_id: id, mode: 'auto', hours: 24 }}
    />
  );
}
function RuleForm({ initial }: { initial: Rule }) {
  const [rule, set] = useState(initial);
  return (
    <form
      className="flex items-center gap-3 mb-4 flex-wrap"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await apiPut('/api/publication', rule);
          showToast('已保存，发布时将检查必需平台', 'success');
        } catch {
          /* API 提示 */
        }
      }}
    >
      新版本发布方式
      <Select
        aria-label="新版本发布方式"
        value={rule.mode}
        onChange={(e) => set({ ...rule, mode: e.target.value })}
        options={[
          { value: 'auto', label: '自动发布' },
          { value: 'review', label: '人工审核' },
          { value: 'delay', label: '延时发布' },
        ]}
      />
      {rule.mode === 'delay' && (
        <label>
          入库后{' '}
          <Input
            type="number"
            min={1}
            max={720}
            required
            value={rule.hours}
            onChange={(e) => set({ ...rule, hours: Number(e.target.value) })}
          />{' '}
          小时
        </label>
      )}
      <fieldset className="flex flex-wrap gap-2">
        <legend>必需平台（不选则任一平台）</legend>
        {Object.entries({
          windows: 'Windows',
          macos: 'macOS',
          linux: 'Linux',
          android: 'Android',
          other: '其他',
        }).map(([id, label]) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={rule.platforms?.includes(id) ?? false}
              onChange={(e) =>
                set({
                  ...rule,
                  platforms: e.target.checked
                    ? [...(rule.platforms ?? []), id]
                    : (rule.platforms ?? []).filter((p) => p !== id),
                })
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
      <Button size="sm" type="submit">
        保存策略
      </Button>
    </form>
  );
}
export function PublicationControls({
  row,
  refresh,
}: {
  row: {
    id: number;
    status: string;
    scheduled_at: string | null;
    issue_note: string | null;
    upstream_missing: boolean;
  };
  refresh: () => Promise<void>;
}) {
  const [time, setTime] = useState('');
  const [note, setNote] = useState(row.issue_note ?? '');
  const [busy, setBusy] = useState(false);
  async function update(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await apiPatch('/api/releases/' + row.id, body);
      await refresh();
      showToast('版本已更新', 'success');
    } catch {
      /* API 提示 */
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset disabled={busy} className="space-y-3 border-y py-3 text-sm">
      {row.upstream_missing ? (
        <p>上游版本不可用，暂停发布</p>
      ) : row.status === 'DRAFT' ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => update({ status: 'ACTIVE', expected: row.status })}>
            审核通过并发布
          </Button>
          {row.scheduled_at && (
            <>
              <span>计划于 {new Date(row.scheduled_at).toLocaleString()} 发布</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => update({ status: 'DRAFT', expected: row.status })}
              >
                取消定时
              </Button>
            </>
          )}
          <Input
            aria-label="本地发布时间"
            type="datetime-local"
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!time}
            onClick={() =>
              update({
                status: 'DRAFT',
                expected: row.status,
                scheduled_at: new Date(time).toISOString(),
              })
            }
          >
            定时发布
          </Button>
        </div>
      ) : (
        ['ACTIVE', 'PRERELEASE', 'ARCHIVED'].includes(row.status) && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => update({ status: 'DRAFT', expected: row.status })}
          >
            转为待审并隐藏
          </Button>
        )
      )}
      <label className="block">
        版本问题公告（填写后提示暂缓升级，清空可解除）
        <textarea
          className="w-full rounded border p-2 bg-transparent"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <Button
        size="sm"
        disabled={note === (row.issue_note ?? '')}
        onClick={() => update({ issue_note: note })}
      >
        保存公告
      </Button>
    </fieldset>
  );
}
