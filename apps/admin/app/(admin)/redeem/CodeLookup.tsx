'use client';

import BindingAction from './BindingAction';
import { useState } from 'react';
import { Button, Card, Input, showToast } from '@cncopy/ui';
import { apiPatch, apiPost } from '@/lib/api-client';

interface Detail {
  id: number;
  site_id: number;
  member_id:number|null;
  code_prefix: string;
  batch_id: number | null;
  order_id: string | null;
  enabled: boolean;
  used_count: number;
  max_uses: number | null;
  expires_at: string | null;
  valid_from: string;
  tickets: {
    id: number;
    site_id: number;
    asset_id: number;
    status: string;
    created_at: string;
    expires_at: string;
  }[];
  attempts: {
    ticket_id: number;
    state: string;
    outcome: string | null;
    started_at: string;
    bytes_sent: number;
    refunded: boolean;
  }[];
}
const date = (iso: string) => new Date(iso).toLocaleString('zh-CN');

export default function CodeLookup({ reload }: { reload: () => void }) {
  const [code, setCode] = useState('');
  const [row, setRow] = useState<Detail>();
  const [busy, setBusy] = useState(false);
  const [uses, setUses] = useState('1');
  const [days, setDays] = useState('7');

  async function search() {
    setBusy(true);
    setRow(undefined);
    try {
      setRow(await apiPost<Detail>('/api/redeem-codes/lookup', { code }));
      setCode('');
    } catch {
      /* api-client 已提示错误 */
    } finally {
      setBusy(false);
    }
  }

  async function adjust(change: Record<string, number | boolean>, message: string) {
    if (!row || busy || !window.confirm('确认对 ' + row.code_prefix + '… ' + message + '？'))
      return;
    setBusy(true);
    try {
      const updated = await apiPatch<Pick<Detail, 'max_uses' | 'enabled' | 'expires_at'>>(
        '/api/redeem-codes/' + row.id,
        change,
      );
      setRow({ ...row, ...updated });
      showToast('兑换码已更新', 'success');
      reload();
    } catch {
      /* api-client 已提示错误 */
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mb-6">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <Input
          label="单码售后查询"
          value={code}
          type="password"
          autoComplete="off"
          maxLength={256}
          placeholder="粘贴完整兑换码"
          disabled={busy}
          onChange={(e) => {
            setCode(e.target.value);
            setRow(undefined);
          }}
        />
        <Button type="submit" disabled={busy || !code.trim()}>
          查询兑换码
        </Button>
      </form>
      {row && (
        <div className="mt-5 space-y-3 text-sm">
          <p>
            <strong>{row.code_prefix}…</strong> · 站点 #{row.site_id} · 批次 #{row.batch_id ?? '—'}{' '}
            {row.order_id && ' · 订单 ' + row.order_id}
          </p>
          <p>
            {row.enabled ? '已启用' : '已禁用'} · 已用 {row.used_count} · 剩余{' '}
            {row.max_uses == null ? '不限' : Math.max(0, row.max_uses - row.used_count)} ·{' '}
            {date(row.valid_from)} 生效 ·{' '}
            {row.expires_at ? date(row.expires_at) + ' 到期' : '永久有效'}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <BindingAction key={row.id} code={row} change={member_id=>setRow({...row,member_id})}/>
            {row.max_uses != null && (
              <>
                <Input
                  type="number"
                  min={1}
                  label="增加次数"
                  value={uses}
                  onChange={(e) => setUses(e.target.value)}
                />
                <Button
                  disabled={busy || !(+uses > 0)}
                  onClick={() => void adjust({ add_uses: +uses }, '补 ' + uses + ' 次')}
                >
                  补次数
                </Button>
              </>
            )}
            {row.expires_at && (
              <>
                <Input
                  type="number"
                  min={1}
                  label="延长天数"
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                />
                <Button
                  disabled={busy || !(+days > 0)}
                  onClick={() => void adjust({ extend_days: +days }, '延期 ' + days + ' 天')}
                >
                  延期
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => void adjust({ enabled: !row.enabled }, row.enabled ? '禁用' : '启用')}
            >
              {row.enabled ? '禁用' : '启用'}
            </Button>
          </div>
          <p className="text-xs text-[var(--color-muted-foreground)]">
            过期码从现在起延期，禁用仅阻止新兑换。下方显示最近 30 张 Ticket 和其中最近 200
            次下载尝试。
          </p>
          {!row.tickets.length && <p>暂无 Ticket</p>}
          {row.tickets.map((t) => (
            <details key={t.id} className="border-t border-[var(--color-border)] pt-2">
              <summary className="cursor-pointer">
                Ticket #{t.id} · {t.status} · 站点 #{t.site_id} / 文件 #{t.asset_id} ·{' '}
                {date(t.created_at)} 签发 · {date(t.expires_at)} 到期
              </summary>
              {!row.attempts.some((a) => a.ticket_id === t.id) && <p>当前范围内暂无尝试记录</p>}
              {row.attempts
                .filter((a) => a.ticket_id === t.id)
                .map((a, i) => (
                  <p key={i} className="ml-4 mt-2">
                    {date(a.started_at)} · {a.state} · {a.outcome ?? '—'} · {a.bytes_sent} B{' '}
                    {a.refunded && ' · 已退次'}
                  </p>
                ))}
            </details>
          ))}
        </div>
      )}
    </Card>
  );
}
