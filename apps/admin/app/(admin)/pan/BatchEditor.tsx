import { useState } from 'react';
import { Button, Checkbox, Input, Modal, Textarea, showToast } from '@cncopy/ui';
import { PAN_PROVIDER_LABELS } from '@cncopy/shared/enums';
import { ResourceSelect } from '@/components/ResourceSelect';
import { projectOptions } from '@/lib/use-site-directory';
import { apiGet, useApi, apiPost, messageForError } from '@/lib/api-client';
import { panHome, parsePanBatch, parsePanShare, validPanUrl } from '@/lib/pan-share';
import {
  needsUpdate,
  providers,
  type Distribution,
  type PanProject,
  type Provider,
  type Saved,
} from './model';
import { UploadFiles } from './UploadFiles';

type Line = { provider: Provider; url: string; code: string };
interface Props {
  projects: PanProject[];
  distributions: Distribution[];
  initialProject?: number;
  onClose: () => void;
  onSaved: Saved;
}

export function BatchEditor({
  projects: currentProjects,
  distributions: currentRows,
  initialProject,
  onClose,
  onSaved,
}: Props) {
  // 检测完成会刷新列表，保留打开表单时核对过的版本和渠道修订号。
  const [{ projects, distributions: loaded }] = useState({
    projects: currentProjects,
    distributions: currentRows,
  });
  const [projectId, setProjectId] = useState(initialProject ?? 0);
  const current = useApi<{ distributions: Distribution[] }>(
    () =>
      projectId
        ? apiGet('/api/pan-distributions?project_id=' + projectId)
        : Promise.resolve({ distributions: [] }),
    [projectId],
  );
  const distributions = current.data?.distributions.some((d) => d.project_id === projectId)
    ? current.data.distributions
    : loaded;
  const [lines, setLines] = useState<Line[]>([]);
  const [bulk, setBulk] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [check, setCheck] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const project = projects.find((p) => p.id === projectId);
  const existing = new Map(
    distributions.filter((d) => d.project_id === projectId).map((d) => [d.provider, d]),
  );
  const locked = (p: Provider) => ['INVALID', 'DISABLED'].includes(existing.get(p)?.status ?? '');
  const filled = lines.filter((l) => l.url.trim());
  const edited = lines.filter((l) => existing.has(l.provider));
  const reusable: Line[] = [];
  for (const row of existing.values()) {
    if (
      row.provider === 'NONE' ||
      !row.url ||
      !needsUpdate(row) ||
      lines.some((l) => l.provider === row.provider)
    )
      continue;
    reusable.push({ provider: row.provider, url: row.url, code: row.access_code ?? '' });
  }
  function changeLines(next: Line[]) {
    setLines(next);
    setConfirm(false);
    setError('');
  }
  function issue(line: Line) {
    const old = existing.get(line.provider);
    if (!line.url.trim())
      return old
        ? '已有渠道请填写新分享或沿用原链接。'
        : line.code.trim()
          ? '有提取码时请填写链接。'
          : '';
    const parsed = parsePanShare(line.url);
    if ('error' in parsed) return parsed.error;
    if (!validPanUrl(line.url.trim())) return '请填写单条完整链接。';
    if (parsed.provider && parsed.provider !== line.provider)
      return '链接属于' + PAN_PROVIDER_LABELS[parsed.provider] + '，请核对网盘类型。';
    if (old?.pan_health === 'dead' && line.url === old.url) return '原分享已失效，请更换链接。';
    return '';
  }
  function update(provider: Provider, patch: Partial<Line>) {
    changeLines(lines.map((l) => (l.provider === provider ? { ...l, ...patch } : l)));
  }
  function toggle(provider: Provider) {
    changeLines(
      lines.some((l) => l.provider === provider)
        ? lines.filter((l) => l.provider !== provider)
        : [...lines, { provider, url: '', code: '' }],
    );
  }
  function importText() {
    const next = [...lines];
    const seen = new Set<Provider>();
    for (const share of parsePanBatch(bulk)) {
      if ('error' in share) return setError(share.error);
      const p = share.provider;
      if (!p || p === 'NONE') return setError('有链接无法识别网盘，请在下方选择网盘手动添加。');
      const name = PAN_PROVIDER_LABELS[p];
      if (locked(p)) return setError(name + ' 已停用或标为失效，请单独编辑。');
      if (seen.has(p)) return setError(name + ' 出现多次，请每种网盘保留一条。');
      seen.add(p);
      const index = next.findIndex((l) => l.provider === p);
      const old = existing.get(p);
      const line = {
        provider: p,
        url: share.url,
        code: share.code ?? (old?.url === share.url ? (old.access_code ?? '') : ''),
      };
      if (index < 0) next.push(line);
      else if (next[index]?.url || next[index]?.code)
        return setError(name + ' 已填入内容，请先移除该行再导入。');
      else next[index] = line;
    }
    changeLines(next);
    setBulk('');
  }
  const unchanged = lines.every((line) => {
    const old = existing.get(line.provider);
    return (
      old &&
      old.status !== 'PENDING' &&
      old.url === line.url.trim() &&
      (old.access_code ?? '') === line.code.trim()
    );
  });
  const blocked =
    !project ||
    !lines.length ||
    !!bulk.trim() ||
    lines.some(issue) ||
    (unchanged && !confirm && !check);
  async function save() {
    if (blocked || saving) return;
    setSaving(true);
    try {
      const result = await apiPost<{ ids: number[]; checkable: number[] }>(
        '/api/pan-distributions/batch',
        {
          project_id: projectId,
          release_id: confirm && filled.length ? project.release?.id : undefined,
          items: lines.map((l) => {
            const old = existing.get(l.provider);
            return {
              provider: l.provider,
              id: old?.id,
              revision: old?.revision,
              url: l.url.trim() || null,
              access_code: l.code.trim() || null,
            };
          }),
        },
        { toast: false },
      );
      showToast(
        '已登记 ' +
          filled.length +
          ' 条分享，新增 ' +
          (lines.length - filled.length) +
          ' 条待上传任务',
        'success',
      );
      onSaved(check ? result.checkable : []);
    } catch (e) {
      setError(messageForError(e, '批量保存失败，请重试'));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      closable={!saving}
      title="多网盘批量分发"
      size="xl"
      description="同一项目可同时登记多条分享。新渠道留空链接会创建待上传任务。"
      footerClassName="justify-end flex-wrap max-sm:gap-2 max-sm:px-3"
      footer={
        <>
          {error && (
            <p role="alert" className="w-full text-sm text-[var(--color-danger)]">
              {error}
            </p>
          )}
          {filled.length > 0 && (
            <fieldset disabled={saving} className="flex w-full flex-wrap gap-x-5 gap-y-2">
              {project?.release && (
                <Checkbox
                  className="min-w-0 break-all"
                  label={'确认所填分享均包含 ' + project.release.tag + ' 的文件'}
                  checked={confirm}
                  onChange={(e) => setConfirm(e.target.checked)}
                />
              )}
              <Checkbox
                label="保存后检测链接"
                checked={check}
                onChange={(e) => setCheck(e.target.checked)}
              />
            </fieldset>
          )}
          <span className="mr-auto text-xs text-[var(--color-muted-foreground)]">
            新增 {lines.length - edited.length} · 更新 {edited.length}
          </span>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button loading={saving} disabled={blocked || saving} onClick={() => void save()}>
            保存 {lines.length} 个渠道
          </Button>
        </>
      }
    >
      <fieldset disabled={saving} className="grid min-w-0 gap-4">
        <ResourceSelect
          kind="项目"
          label="项目"
          placeholder="请选择项目"
          options={projectOptions(projects)}
          value={String(projectId || '')}
          disabled={lines.length > 0 || !!bulk.trim()}
          onChange={(v) => {
            setProjectId(Number(v));
            setError('');
            setConfirm(false);
          }}
        />
        {project && (
          <>
            <UploadFiles
              key={projectId}
              projectId={projectId}
              expanded={!!initialProject || reusable.length > 0}
            />
            <div className="grid gap-2">
              <Textarea
                label="批量粘贴分享文案"
                placeholder="每条链接另起一行，提取码可以放在链接后或下一行"
                rows={2}
                value={bulk}
                onChange={(e) => {
                  setBulk(e.target.value);
                  setError('');
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[var(--color-muted-foreground)]">
                  也可直接选择网盘，逐项填写。已禁用和已失效的渠道需单独编辑。
                </span>
                {reusable.length > 0 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!!bulk.trim()}
                    onClick={() => changeLines([...lines, ...reusable])}
                  >
                    沿用待更新链接（{reusable.length}）
                  </Button>
                )}
                <Button variant="secondary" size="sm" disabled={!bulk.trim()} onClick={importText}>
                  识别并填入
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {providers.map(({ value, label }) => {
                const active = lines.some((l) => l.provider === value);
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={locked(value)}
                    aria-pressed={active}
                    onClick={() => toggle(value)}
                    className={
                      'rounded-md border px-3 py-1.5 text-sm disabled:opacity-40 ' +
                      (active
                        ? 'border-[var(--color-primary)] bg-[var(--color-info-soft)] text-[var(--color-primary)]'
                        : 'border-[var(--color-border)] hover:border-[var(--color-primary)]')
                    }
                  >
                    {active ? '✓ ' : ''}
                    {label}
                    {existing.has(value) ? ' · ' + (locked(value) ? '停用' : '已有') : ''}
                  </button>
                );
              })}
            </div>
            {lines.map((line) => {
              const { provider } = line,
                label = PAN_PROVIDER_LABELS[provider];
              const old = existing.get(provider),
                home = panHome(provider);
              const error = issue(line);
              function paste(text: string) {
                const parsed = parsePanShare(text);
                if ('error' in parsed) update(provider, { url: text, code: '' });
                else
                  update(provider, {
                    url: parsed.url,
                    code: parsed.code ?? (old?.url === parsed.url ? (old.access_code ?? '') : ''),
                  });
              }
              return (
                <div
                  className="grid min-w-0 gap-2 rounded-lg bg-[var(--color-background)] p-3"
                  key={provider}
                >
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <strong>{label}</strong>
                    {home && (
                      <a
                        href={home}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-[var(--color-primary)]"
                      >
                        去上传 ↗
                      </a>
                    )}
                    {old?.url && (
                      <button
                        type="button"
                        className="text-xs text-[var(--color-primary)]"
                        onClick={() =>
                          update(provider, { url: old.url!, code: old.access_code ?? '' })
                        }
                      >
                        沿用原链接
                      </button>
                    )}
                    <button
                      type="button"
                      className="ml-auto text-xs text-[var(--color-muted-foreground)]"
                      onClick={() => toggle(provider)}
                    >
                      移除
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem]">
                    <Input
                      className="min-w-0"
                      aria-label={label + '分享链接'}
                      placeholder="粘贴分享链接或完整文案"
                      value={line.url}
                      onPaste={(e) => {
                        const value = e.clipboardData.getData('text/plain');
                        if (/https?:\/\//i.test(value)) {
                          e.preventDefault();
                          paste(value);
                        }
                      }}
                      onChange={(e) => {
                        const value = e.target.value;
                        const parsed = parsePanShare(value);
                        update(provider, {
                          url: value,
                          code:
                            'code' in parsed && parsed.code
                              ? parsed.code
                              : line.url === old?.url
                                ? ''
                                : line.code,
                        });
                      }}
                    />
                    <Input
                      className="min-w-0"
                      aria-label={label + '提取码'}
                      placeholder="提取码"
                      value={line.code}
                      onChange={(e) => update(provider, { code: e.target.value })}
                    />
                  </div>
                  {error ? (
                    <p className="text-xs text-[var(--color-danger)]">{error}</p>
                  ) : (
                    <p className="break-all text-xs text-[var(--color-muted-foreground)]">
                      {old?.url
                        ? line.url === old.url
                          ? '沿用已有分享'
                          : '将替换 ' + old.url
                        : line.url
                          ? '保存后就绪'
                          : '保存为待上传'}
                      {old?.status === 'AUTH_REQUIRED' && ' · 保留需授权状态'}
                    </p>
                  )}
                </div>
              );
            })}
          </>
        )}
      </fieldset>
    </Modal>
  );
}
