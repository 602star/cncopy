import { useState } from 'react';
import { Button, Checkbox, Input, Modal, Select, Textarea, showToast } from '@cncopy/ui';
import {
  PAN_PROVIDER_LABELS,
  type DistributionStatus,
  type PanProvider,
} from '@cncopy/shared/enums';
import { ResourceSelect } from '@/components/ResourceSelect';
import { apiGet, useApi, apiPatch, apiPost, messageForError } from '@/lib/api-client';
import { panHome, parsePanShare, validPanUrl } from '@/lib/pan-share';
import { projectOptions } from '@/lib/use-site-directory';

import { UploadFiles } from './UploadFiles';

import {
  providers,
  statusLabel,
  unused,
  needsUpdate,
  type PanProject,
  type Distribution,
  type Saved,
} from './model';
interface Props {
  item: Distribution | null;
  projects: PanProject[];
  initialProject?: number;
  hasNext: boolean;
  distributions: Distribution[];
  onClose: () => void;
  onSaved: Saved;
}

export function PanEditor({
  item,
  projects,
  distributions: loaded,
  initialProject,
  hasNext,
  onClose,
  onSaved,
}: Props) {
  const [projectId, setProjectId] = useState(item?.project_id ?? initialProject ?? 0);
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
  const [provider, setProvider] = useState<PanProvider>(
    item && item.provider !== 'NONE'
      ? item.provider
      : (unused(distributions, projectId)[0]?.value ?? 'QUARK'),
  );
  const [text, setText] = useState(item?.url ?? '');
  const [code, setCode] = useState(item?.access_code ?? '');
  const [order, setOrder] = useState(String(item?.sort_order ?? 0));
  const [manualStatus, setManualStatus] = useState<DistributionStatus | null>(
    item?.status === 'PENDING' && !item.url ? null : (item?.status ?? null),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const pending = item?.status === 'PENDING';
  const [check, setCheck] = useState(false);
  const [confirm, setConfirm] = useState(!item || pending);
  const project = projects.find((p) => p.id === projectId);
  const release = item ? item.release : project?.release;
  const home = panHome(provider);
  const parsed = text.trim() ? parsePanShare(text) : null;
  // 已登记的自定义地址在只修改优先级等字段时应原样保留。
  const url =
    text === item?.url && validPanUrl(text) ? text : parsed && 'url' in parsed ? parsed.url : '';
  const status = manualStatus ?? (url ? 'READY' : 'PENDING');
  const linkError = parsed && 'error' in parsed ? parsed.error : undefined;
  const duplicate = distributions.find(
    (d) => d.project_id === projectId && d.provider === provider && provider !== item?.provider,
  );
  const validOrder =
    order !== '' && Number.isInteger(Number(order)) && Number(order) >= 0 && Number(order) <= 9999;
  const blocked = !provider || !!duplicate || !!linkError || !validOrder;
  const hidden = status === 'DISABLED' || status === 'INVALID';
  const dead = item?.pan_health === 'dead' && url === item.url;

  function changeShare(value: string, pasted = false) {
    setError('');
    const result = parsePanShare(value);
    const share = 'url' in result ? result : null;
    setText(pasted && share ? share.url : value);
    if (
      share?.provider &&
      (pasted || !parsed || !('provider' in parsed) || share.provider !== parsed.provider)
    )
      setProvider(share.provider);
    // 新分享没有提取码时，不能将上一条链接的密码带到前台。
    if (share?.code) setCode(share.code);
    else if (url && share?.url !== url) setCode('');
    if (!value.trim() && status === 'READY') setManualStatus(null);
  }

  const canCheck = !!url && ['READY', 'AUTH_REQUIRED', 'INVALID'].includes(status);
  const canConfirm = !!url && ['READY', 'AUTH_REQUIRED'].includes(status) && !dead;
  const canNext = hasNext && !blocked && (status !== 'PENDING' || !!url);
  async function save(next = false) {
    if (blocked || saving || provider === 'NONE') return;
    if (!projectId) return setError('请选择项目');
    if (!url && ['READY', 'AUTH_REQUIRED'].includes(status))
      return setError('请先填写分享链接，或改为「待上传」');
    const fields = {
      provider,
      release_id: canConfirm && confirm ? release?.id : undefined,
      url: url || null,
      access_code: code.trim() || null,
      sort_order: Number(order),
    };
    setSaving(true);
    try {
      const result = item
        ? await apiPatch<{ id: number }>(
            '/api/pan-distributions/' + item.id,
            { ...fields, status, revision: item.revision },
            { toast: false },
          )
        : await apiPost<{ id: number }>(
            '/api/pan-distributions',
            { ...fields, project_id: projectId },
            { toast: false },
          );
      showToast('已保存为「' + statusLabel[status] + '」', 'success');
      onSaved(check && canCheck ? [result.id] : [], next);
    } catch (err) {
      setError(messageForError(err, '保存失败，请重试'));
    } finally {
      setSaving(false);
    }
  }

  const action =
    status === 'PENDING'
      ? '保存为待上传'
      : item?.status === 'PENDING' && status === 'READY'
        ? '保存并标记就绪'
        : '保存';
  const linkClass = 'text-sm text-[var(--color-primary)] hover:underline';
  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      size="lg"
      footerClassName="justify-end flex-wrap max-sm:gap-1 max-sm:px-2"
      closable={!saving}
      title={
        item
          ? (item.status === 'PENDING' ? '填写网盘分享' : '编辑网盘渠道') +
            ' · ' +
            (item.project_name ?? '#' + projectId)
          : '新增网盘渠道'
      }
      description={
        pending
          ? '按顺序核对文件、上传并登记分享。'
          : '渠道按项目保存，更新文件夹时可沿用原分享链接。'
      }
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          {hasNext && (
            <Button
              variant="secondary"
              size="sm"
              title="Ctrl / ⌘ + Enter"
              disabled={saving || !canNext}
              onClick={() => void save(true)}
            >
              保存并下一条
            </Button>
          )}
          <Button
            className="max-sm:px-2"
            loading={saving}
            disabled={saving || blocked}
            onClick={() => void save()}
          >
            {action}
          </Button>
        </>
      }
    >
      <fieldset
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            if (!hasNext || canNext) void save(canNext);
          }
        }}
        disabled={saving}
        className="grid min-w-0 gap-4"
        onChange={() => setError('')}
      >
        {!item && (
          <ResourceSelect
            disabled={!!initialProject}
            kind="项目"
            label="项目"
            placeholder="请选择项目"
            options={projectOptions(projects)}
            value={String(projectId || '')}
            onChange={(value) => {
              setProjectId(Number(value));
              if (!text) setProvider(unused(distributions, Number(value))[0]?.value ?? 'QUARK');
              setError('');
            }}
          />
        )}
        {item && (dead || status === 'INVALID') && (
          <p className="rounded-md bg-[var(--color-danger-soft)] p-3 text-sm text-[var(--color-danger-soft-foreground)]">
            分享已失效。请先打开原链接核对，再粘贴新链接。
            {status === 'INVALID' && '更换后请在发布状态中选择「就绪」。'}
          </p>
        )}
        {item && needsUpdate(item) && (
          <p className="rounded-md bg-[var(--color-warning-soft)] p-3 text-sm text-[var(--color-warning-soft-foreground)]">
            上次确认 {item.uploaded?.tag ?? '暂无记录'} · 当前 {release?.tag}，请核对网盘中的文件。
          </p>
        )}
        {pending && <Step n={1}>核对最新发布文件</Step>}
        {projectId > 0 && (
          <UploadFiles
            key={projectId}
            projectId={projectId}
            expanded={pending || !!(item && needsUpdate(item))}
          />
        )}
        {pending && <Step n={2}>在网盘上传文件并创建分享</Step>}
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-40 flex-1">
            <Select
              label="网盘类型"
              options={
                initialProject
                  ? [
                      ...(duplicate ? [{ value: '', label: '请选择其他网盘' }] : []),
                      ...unused(distributions, projectId),
                    ]
                  : providers
              }
              value={initialProject && duplicate ? '' : provider}
              onChange={(e) => setProvider(e.target.value as PanProvider)}
            />
          </div>
          {home && (
            <a
              href={home}
              target="_blank"
              rel="noopener noreferrer"
              className={linkClass + ' py-3'}
            >
              打开{PAN_PROVIDER_LABELS[provider]} ↗
            </a>
          )}
        </div>
        {pending && <Step n={3}>粘贴分享文案，核对识别结果</Step>}
        <div className="grid gap-2">
          <Textarea
            label="网盘分享链接"
            rows={2}
            spellCheck={false}
            data-autofocus={item ? true : undefined}
            placeholder="粘贴完整分享文案或链接，自动识别网盘类型和提取码"
            value={text}
            error={linkError}
            aria-invalid={!!linkError}
            onPaste={(e) => {
              const value = e.clipboardData.getData('text/plain');
              if (/https?:\/\//i.test(value)) {
                e.preventDefault();
                changeShare(value, true);
              }
            }}
            onChange={(e) => changeShare(e.target.value, e.target.value.includes('\n'))}
          />
          {url && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-muted-foreground)]">
              <span>
                {parsed && 'provider' in parsed && parsed.provider
                  ? '识别为' +
                    PAN_PROVIDER_LABELS[parsed.provider] +
                    (parsed.provider !== provider ? '，请核对网盘类型' : '')
                  : '请确认网盘类型'}
                {parsed && 'code' in parsed && parsed.code && parsed.code !== code.trim()
                  ? '，提取码与链接中的不同'
                  : ''}
              </span>
              <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
                打开分享核对 ↗
              </a>
            </div>
          )}
        </div>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <Input
            label="提取码"
            placeholder="无提取码可留空"
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          {canCheck && (
            <Checkbox
              className="py-2"
              label="保存后检测链接"
              checked={check}
              onChange={(e) => setCheck(e.target.checked)}
            />
          )}
        </div>
        {canConfirm &&
          release &&
          (item?.uploaded?.id !== release.id || item.url !== url || item.provider !== provider) && (
            <Checkbox
              label={'确认网盘已包含 ' + release.tag + ' 的文件'}
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
            />
          )}
        <details
          open={!pending}
          className="rounded-md border border-[var(--color-border)] px-3 py-2"
        >
          <summary className="cursor-pointer text-sm font-medium">更多设置</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {item && (
              <Select
                label="发布状态"
                options={Object.entries(statusLabel).map(([value, label]) => ({ value, label }))}
                value={status}
                onChange={(e) => setManualStatus(e.target.value as DistributionStatus)}
              />
            )}
            <Input
              type="number"
              min={0}
              max={9999}
              label="优先级"
              value={order}
              onChange={(e) => setOrder(e.target.value)}
              error={validOrder ? undefined : '请填 0 到 9999 的整数'}
            />
          </div>
        </details>
        {duplicate ? (
          <p role="alert" className="text-sm text-[var(--color-danger)]">
            此项目已有{PAN_PROVIDER_LABELS[provider]}，请选择其他网盘或
            <a
              href={'/pan?pan=' + duplicate.id}
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              编辑渠道 #{duplicate.id} ↗
            </a>
            。
          </p>
        ) : (
          <p role="status" className="text-sm text-[var(--color-muted-foreground)]">
            {hidden
              ? '当前为「' + statusLabel[status] + '」，前台不展示。更换链接后可手动改为「就绪」。'
              : status === 'PENDING'
                ? '待上传的渠道不会在前台展示。'
                : dead
                  ? '巡检已确认此分享失效，请更换链接或重新检测。'
                  : '保存后，已开启网盘下载的站点会展示此项目的分享链接。'}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-[var(--color-danger)]">
            {error}
          </p>
        )}
      </fieldset>
    </Modal>
  );
}

function Step({ n, children }: { n: number; children: string }) {
  return (
    <h3 className="flex items-center gap-2 text-sm font-semibold">
      <span className="grid h-5 w-5 place-items-center rounded-full bg-[var(--color-primary)] text-xs text-[var(--color-primary-foreground)]">
        {n}
      </span>
      {children}
    </h3>
  );
}
