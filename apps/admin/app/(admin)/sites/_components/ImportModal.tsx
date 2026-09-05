'use client';

import { useState } from 'react';
import { Button, Modal, Select } from '@cncopy/ui';
import { apiPost } from '@/lib/api-client';
import type { ImportPreview, ImportResult } from './types';

export function ImportModal({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported: (result: ImportResult) => void;
}) {
  const [text, setText] = useState('');
  const [onConflict, setOnConflict] = useState<'error' | 'update'>('error');
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  function reset() {
    setText('');
    setOnConflict('error');
    setPreview(null);
    setError(null);
    setResult(null);
  }

  function close() {
    reset();
    onClose();
  }

  function handleTextChange(next: string) {
    setText(next);
    setResult(null);
    if (!next.trim()) {
      setPreview(null);
      setError(null);
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(next);
    } catch {
      setPreview(null);
      setError('JSON 解析失败，请检查格式');
      return;
    }
    const b = (parsed ?? {}) as Record<string, unknown>;
    if (typeof b !== 'object' || b === null || Array.isArray(b)) {
      setPreview(null);
      setError('不是有效的 JSON 对象');
      return;
    }
    if (b.schema_version !== 1) {
      setPreview(null);
      setError('schema_version 必须为 1');
      return;
    }
    if (b.kind !== 'cncopy.site-bundle') {
      setPreview(null);
      setError('kind 必须为 "cncopy.site-bundle"');
      return;
    }
    const project = (b.project ?? {}) as Record<string, unknown>;
    const site = (b.site ?? {}) as Record<string, unknown>;
    const content = (b.content ?? {}) as Record<string, unknown>;
    const home = (content.home ?? {}) as Record<string, unknown>;
    if (typeof project.key !== 'string' || !project.key || typeof site.domain !== 'string' || !site.domain) {
      setPreview(null);
      setError('缺少 project.key 或 site.domain');
      return;
    }
    setError(null);
    setPreview({
      project: project.key,
      site: site.domain,
      hosts: Array.isArray(b.hosts) ? b.hosts.length : 0,
      faq: Array.isArray(content.faq) ? content.faq.length : 0,
      features: Array.isArray(home.features) ? home.features.length : 0,
    });
  }

  async function submit() {
    if (!preview) return;
    let bundle: unknown;
    try {
      bundle = JSON.parse(text);
    } catch {
      setError('JSON 解析失败，请检查格式');
      return;
    }
    setImporting(true);
    setResult(null);
    try {
      const r = await apiPost<ImportResult>('/api/sites/import', { bundle, onConflict });
      setResult(r);
      onImported(r);
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setImporting(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title="导入站点定义包" size="lg">
      {result ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--color-success-soft)] bg-[var(--color-success-soft)] p-4">
            <p className="font-medium text-[var(--color-success-soft-foreground)]">站点「{result.domain}」导入成功</p>
            <p className="mt-1 text-sm text-[var(--color-success-soft-foreground)]/80">站点 ID：#{result.site_id}。新站点为 DRAFT 状态，请在列表中找到它运行「健康检查」后发布。</p>
          </div>
          <div className="flex justify-end gap-3">
            <Button onClick={close}>完成</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-[var(--color-muted-foreground)]">粘贴或上传一个站点定义包 JSON（可用外部 AI 按模板生成），导入后即可建立中文站。</p>
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">站点定义包 JSON</label>
            <textarea
              value={text}
              onChange={(e) => handleTextChange(e.target.value)}
              rows={10}
              placeholder='{ "schema_version": 1, "kind": "cncopy.site-bundle", … }'
              className="w-full rounded-md border border-[var(--color-border)] px-3 py-2 font-mono text-xs focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
            />
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void file.text().then((t) => handleTextChange(t));
              }}
              className="mt-2 block text-xs text-[var(--color-muted-foreground)]"
            />
          </div>
          {error && <p className="rounded-md border border-[var(--color-danger-soft)] bg-[var(--color-danger-soft)] px-3 py-2 text-sm text-[var(--color-danger)]">{error}</p>}
          {preview && !error && (
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3 text-sm">
              <p className="font-medium text-[var(--color-foreground)]">预览</p>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
                <dt className="text-[var(--color-muted-foreground)]">项目</dt><dd className="text-[var(--color-foreground)]">{preview.project}</dd>
                <dt className="text-[var(--color-muted-foreground)]">主域名</dt><dd className="text-[var(--color-foreground)]">{preview.site}</dd>
                <dt className="text-[var(--color-muted-foreground)]">Hosts</dt><dd className="text-[var(--color-foreground)]">{preview.hosts}</dd>
                <dt className="text-[var(--color-muted-foreground)]">FAQ</dt><dd className="text-[var(--color-foreground)]">{preview.faq}</dd>
              </dl>
            </div>
          )}
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">冲突处理</label>
            <Select
              value={onConflict}
              onChange={(e) => setOnConflict(e.target.value === 'update' ? 'update' : 'error')}
              options={[
                { value: 'error', label: '遇冲突中止（默认，不允许覆盖已存在站点）' },
                { value: 'update', label: '覆盖更新（幂等，保留现有状态）' },
              ]}
            />
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={close}>取消</Button>
            <Button onClick={() => void submit()} loading={importing}>导入</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
