'use client';
import { useDeployment } from '@/components/DeploymentContext';
import { previewOrigin } from '@/lib/deployment';

import { ResourceSelect } from '@/components/ResourceSelect';
import { siteOptions, type SiteSummary } from '@/lib/use-site-directory';
import { useEffect, useState } from 'react';
import { Button, ConfirmDialog, showToast } from '@cncopy/ui';
import { apiGet, apiPost, apiPut } from '@/lib/api-client';

import type { ProjectSummary } from '@/lib/project-classification';

type Target = SiteSummary & { version: number; hasDraft: boolean; draft: string;
  published: string; sourceHash: string; outdated: boolean; draftRevisionId: number };
export default function ReleaseSummaryEditor({ releaseId, releaseTag, project }: { releaseId: number; releaseTag: string; project?: ProjectSummary }) {
  const { webOrigin } = useDeployment();
  const [targets, setTargets] = useState<Target[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [hash, setHash] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(false);
  const target = targets.find(t => t.id === selected);
  const dirty = text !== (target?.draft ?? '') || hash !== (target?.sourceHash ?? '');
  function choose(t: Target) { setSelected(t.id); setText(t.draft); setHash(t.sourceHash); }
  async function load() {
    const data = await apiGet<{ sites: Target[] }>(`/api/releases/${releaseId}/summary`);
    setTargets(data.sites); setError(false);
    return data.sites;
  }
  useEffect(() => {
    let active = true;
    apiGet<{ sites: Target[] }>(`/api/releases/${releaseId}/summary`)
      .then(data => { if (active) { setTargets(data.sites); if (data.sites[0]) choose(data.sites[0]); } })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [releaseId]);
  async function generate() {
    setBusy(true);
    try {
      const draft = await apiPost<{ draft: string; sourceHash: string }>(`/api/releases/${releaseId}/summary-draft`, {});
      setText(draft.draft); setHash(draft.sourceHash);
      showToast('已生成摘要，请核对后保存', 'success');
    } catch { /* 保留原编辑 */ } finally { setBusy(false); }
  }
  async function save(publish: boolean) {
    if (!target) return;
    setBusy(true);
    try {
      const result = await apiPut<{ fileSynced: boolean }>(`/api/releases/${releaseId}/summary`, {
        siteId: target.id, version: target.version, summary: text, sourceHash: hash, publish,
      });
      const updated = await load();
      const next = updated.find(t => t.id === target.id); if (next) choose(next);
      setConfirm(false);
      showToast(publish ? result.fileSynced ? '摘要已发布' : '摘要已发布，文件副本待同步' : '摘要草稿已保存', 'success');
    } catch { /* 冲突时保留本地摘要 */ } finally { setBusy(false); }
  }
  async function preview() {
    if (!target) return;
    setBusy(true);
    try {
      const data = await apiPost<{ token: string }>('/api/preview-token', { siteId: target.id, revisionId: target.draftRevisionId });
      window.open(`${previewOrigin(webOrigin)}/releases/${encodeURIComponent(releaseTag)}?preview=${encodeURIComponent(data.token)}`, '_blank', 'noopener');
    } catch { /* 错误提示由 API 处理 */ } finally { setBusy(false); }
  }
  return <section className="mb-4 space-y-3 rounded-md border border-[var(--color-border)] p-4">
    <h3 className="font-medium">中文更新摘要</h3>
    {error ? <Button onClick={() => void load().then(list => { if (list[0]) choose(list[0]); }).catch(() => setError(true))}>重新加载摘要</Button> :
      targets.length === 0 ? <p className="text-sm">该项目暂无站点。</p> : <>
      <ResourceSelect kind="站点" ariaLabel="摘要站点" value={String(selected ?? '')} disabled={busy}
        options={siteOptions(targets, project ? [project] : [])}
        onChange={(value) => { const next = targets.find(t => t.id === Number(value)); if (next && (!dirty || window.confirm('放弃尚未保存的摘要？'))) choose(next); }} />
      <p className="text-xs text-[var(--color-muted-foreground)]">{target?.draft && target.draft !== target.published ? '摘要草稿待发布' : target?.published ? '摘要已发布' : '尚未填写摘要'} · {target?.hasDraft ? '站点有未发布内容，请保存草稿后统一发布' : '可直接发布摘要'}{target?.outdated ? ' · 原文已更新，请重新核对摘要' : ''}</p>
      {target?.published && <p className="border-l-2 border-[var(--color-border)] pl-3 text-sm">线上：{target.published}</p>}
      <textarea disabled={busy} aria-label="中文摘要" rows={4} maxLength={2000} value={text} onChange={e => setText(e.target.value)}
        className="w-full rounded border border-[var(--color-border)] bg-[var(--color-background)] p-3 text-sm" />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" loading={busy} onClick={() => void generate()}>生成中文摘要草稿</Button>
        <Button size="sm" loading={busy} disabled={!text.trim() || !dirty} onClick={() => void save(false)}>保存摘要草稿</Button>
        <Button size="sm" variant="secondary" disabled={busy || dirty} onClick={() => void preview()}>预览已保存草稿</Button>
        <Button size="sm" disabled={busy || !text.trim() || target?.hasDraft} onClick={() => setConfirm(true)}>发布摘要</Button>
      </div>
      <a className="text-sm underline" href="/content">前往内容管理查看差异与历史</a>
    </>}
    <ConfirmDialog open={confirm} danger={false} title="发布中文摘要" message={<div className="space-y-2"><p>发布到 {target?.domain}：</p><p>{text}</p></div>}
      loading={busy} confirmText="确认发布" onConfirm={() => void save(true)} onCancel={() => setConfirm(false)} />
  </section>;
}
