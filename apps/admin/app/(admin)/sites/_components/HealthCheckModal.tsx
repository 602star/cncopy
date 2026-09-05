'use client';

import { Badge, Button, Modal } from '@cncopy/ui';
import { OVERALL_META, STATUS_META } from './constants';
import type { HealthCheckResponse, Site } from './types';

export function HealthCheckModal({
  site,
  result,
  loading,
  onClose,
  onRerun,
}: {
  site: Site | null;
  result: HealthCheckResponse | null;
  loading: boolean;
  onClose: () => void;
  onRerun: (site: Site) => void;
}) {
  return (
    <Modal open={!!site} onClose={onClose} title={`健康检查 — ${site?.domain ?? ''}`} size="lg">
      {loading ? (
        <p className="py-8 text-center text-sm text-[var(--color-muted-foreground)]">检查中，请稍候…</p>
      ) : result ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
            <Badge variant={OVERALL_META[result.overall].variant}>{OVERALL_META[result.overall].label}</Badge>
            <span className="text-sm text-[var(--color-muted-foreground)]">{result.summary}</span>
          </div>
          <ul className="divide-y divide-[var(--color-border)]">
            {result.checks.map((c) => (
              <li key={c.check} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--color-foreground)]">{c.label}</p>
                  <p className="mt-0.5 break-words text-xs text-[var(--color-muted-foreground)]">{c.detail}</p>
                </div>
                <Badge variant={STATUS_META[c.status].variant} className="shrink-0">{STATUS_META[c.status].label}</Badge>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="py-8 text-center text-sm text-[var(--color-muted-foreground)]">暂无结果</p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <Button variant="ghost" onClick={onClose}>关闭</Button>
        {site && <Button onClick={() => onRerun(site)} loading={loading}>重新检查</Button>}
      </div>
    </Modal>
  );
}
