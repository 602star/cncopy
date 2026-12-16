import { useEffect, useState } from 'react';
import { Badge, showToast } from '@cncopy/ui';
import { PAN_PROVIDER_LABELS, type PanProvider } from '@cncopy/shared/enums';
import { apiPatch, messageForError } from '@/lib/api-client';
import { copyText } from '@/lib/clipboard';
import { parsePanShare } from '@/lib/pan-share';
import { CopyIcon, CheckCircleIcon, RefreshIcon } from '../_components/icons';
import { checkable, needsUpdate, statusLabel, type Distribution } from './model';

const colors: Record<PanProvider, string> = {
  QUARK: 'bg-indigo-100 text-indigo-800',
  BAIDU: 'bg-blue-100 text-blue-800',
  ALIYUN: 'bg-violet-100 text-violet-800',
  UC: 'bg-orange-100 text-orange-900',
  XUNLEI: 'bg-sky-100 text-sky-800',
  GUANGYA: 'bg-amber-100 text-amber-900',
  WUKONG: 'bg-rose-100 text-rose-800',
  TERABOX: 'bg-teal-100 text-teal-800',
  OTHER: 'bg-slate-100 text-slate-700',
  NONE: 'border border-dashed border-[var(--color-border)] text-[var(--color-muted-foreground)]',
};
export function ProviderBadge({ provider }: { provider: PanProvider }) {
  return (
    <span
      className={
        'inline-flex whitespace-nowrap rounded-md px-2 py-1 text-xs font-medium ' + colors[provider]
      }
    >
      {provider === 'NONE' ? '待选择' : PAN_PROVIDER_LABELS[provider]}
    </span>
  );
}

export function ShareCell({ row: d }: { row: Distribution }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy() {
    if (await copyText(d.url + (d.access_code ? '\n提取码：' + d.access_code : '')))
      setCopied(true);
    else showToast('复制失败，请手动复制', 'error');
  }
  const Icon = copied ? CheckCircleIcon : CopyIcon;
  if (!d.url) return <>尚未填写</>;
  return (
    <div className="grid min-w-0 gap-1">
      <a
        href={d.url}
        title={d.url}
        target="_blank"
        rel="noopener noreferrer"
        className="block w-full min-w-0 truncate text-[var(--color-primary)] hover:underline lg:w-0 lg:min-w-full"
      >
        {d.url}
      </a>
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-muted-foreground)]">
        {d.access_code && (
          <code className="max-w-32 truncate" title={d.access_code}>
            提取码 {d.access_code}
          </code>
        )}
        <button
          onClick={() => void copy()}
          className={
            'inline-flex items-center gap-1 rounded p-1 hover:bg-[var(--color-info-soft)] ' +
            (copied ? 'text-[var(--color-success)]' : 'hover:text-[var(--color-primary)]')
          }
        >
          <Icon className="h-3.5 w-3.5" />
          {copied ? '已复制' : '复制分享'}
        </button>
      </div>
    </div>
  );
}

export function QuickShare({
  row,
  distributions,
  reload,
}: {
  row: Distribution;
  distributions: Distribution[];
  reload: () => Promise<void>;
}) {
  const [text, setText] = useState(row.url ?? '');
  const [pastedCode, setPastedCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const parsed = parsePanShare(text);
  const provider = 'url' in parsed ? (parsed.provider ?? row.provider) : row.provider;
  const resolvedCode =
    'url' in parsed
      ? (parsed.code ?? pastedCode ?? (parsed.url === row.url ? row.access_code : null))
      : null;
  const duplicate =
    provider !== 'NONE' &&
    distributions.some(
      (d) => d.id !== row.id && d.project_id === row.project_id && d.provider === provider,
    );
  const error =
    'error' in parsed
      ? parsed.error
      : provider === 'NONE'
        ? '未识别网盘，请点「填链接」选择类型。'
        : duplicate
          ? '该项目已有此网盘，请编辑已有渠道。'
          : '';
  async function save() {
    if (saving || error || !('url' in parsed)) return;
    setSaving(true);
    try {
      await apiPatch(
        '/api/pan-distributions/' + row.id,
        {
          status: 'READY',
          provider,
          url: parsed.url,
          access_code: resolvedCode,
          release_id: row.release?.id,
          revision: row.revision,
        },
        { toast: false },
      );
      showToast(PAN_PROVIDER_LABELS[provider] + '已就绪', 'success');
      await reload();
    } catch (e) {
      setFailure(messageForError(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-1">
      <textarea
        rows={1}
        aria-label={'快速填写 ' + row.project_name + ' #' + row.id}
        placeholder="粘贴分享，回车保存"
        value={text}
        disabled={saving}
        className="w-full min-w-0 resize-none rounded-md border border-[var(--color-border)] bg-[var(--color-background)] px-2.5 py-2 text-sm focus:outline-[var(--color-primary)]"
        onPaste={(e) => {
          const value = e.clipboardData.getData('text/plain');
          if (/https?:\/\//i.test(value)) {
            const share = parsePanShare(value);
            if ('url' in share) {
              e.preventDefault();
              setText(share.url);
              setPastedCode(share.code ?? null);
              setFailure('');
            }
          }
        }}
        onChange={(e) => {
          setText(e.target.value);
          setPastedCode(null);
          setFailure('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && !e.shiftKey) {
            e.preventDefault();
            void save();
          }
        }}
      />
      {text.trim() &&
        (failure || error ? (
          <p role="alert" className="text-xs text-[var(--color-danger)]">
            {failure || error}
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-1 text-xs text-[var(--color-muted-foreground)]">
            {PAN_PROVIDER_LABELS[provider]}
            {resolvedCode ? ' · ' + resolvedCode : ''}
            {row.release ? ' · ' + row.release.tag : ''}
            <button
              disabled={saving}
              onClick={() => void save()}
              className="ml-auto text-[var(--color-primary)]"
            >
              {saving ? '保存中…' : '确认就绪 ↵'}
            </button>
          </div>
        ))}
    </div>
  );
}

function relative(value: string) {
  const minutes = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return minutes + ' 分钟前';
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前';
  return Math.floor(minutes / 1440) + ' 天前';
}

export function StatusCell({
  row: d,
  busy,
  check,
}: {
  row: Distribution;
  busy: boolean;
  check: () => void;
}) {
  const auto = d.pan_health === 'dead' && ['READY', 'AUTH_REQUIRED'].includes(d.status);
  const invalid = auto || d.status === 'INVALID';
  const uncertain = d.pan_health === 'unknown' && !invalid;
  const pending = d.status === 'PENDING';
  const note = invalid
    ? '已隐藏'
    : uncertain
      ? '需人工核对'
      : d.pan_health === 'healthy'
        ? '页面可访问'
        : '尚未检测';
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <Badge
          variant={
            invalid
              ? 'danger'
              : pending || uncertain
                ? 'warning'
                : d.status === 'READY'
                  ? 'success'
                  : 'info'
          }
        >
          {auto
            ? '已自动停用'
            : uncertain && d.status === 'READY'
              ? '已发布 · 待核对'
              : statusLabel[d.status]}
        </Badge>
        {checkable(d) && (
          <button
            aria-label={'重新检测 #' + d.id}
            title="重新检测"
            onClick={check}
            disabled={busy}
            className="rounded p-1 text-[var(--color-muted-foreground)] hover:bg-[var(--color-info-soft)] hover:text-[var(--color-primary)]"
          >
            <RefreshIcon className={'h-3.5 w-3.5 ' + (busy ? 'animate-spin' : '')} />
          </button>
        )}
      </div>
      {d.url && (
        <div className="text-xs text-[var(--color-muted-foreground)]">
          <span title={d.verified_at ? new Date(d.verified_at).toLocaleString('zh-CN') : undefined}>
            {d.verified_at ? relative(d.verified_at) + ' · ' : ''}
            {note}
          </span>
          {uncertain && (
            <span
              tabIndex={0}
              title={
                '可能因访问限制、超时或域名不支持而无法自动判定。' +
                (checkable(d)
                  ? '仍按发布状态展示，请打开分享核对文件和提取码。'
                  : '当前渠道未展示。')
              }
              className="ml-1 cursor-help underline decoration-dotted"
            >
              ?
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function VersionCell({ row: d, edit }: { row: Distribution; edit: () => void }) {
  if (!d.release) return null;
  const label =
    d.uploaded?.id === d.release.id ? '已确认 ' : d.status === 'PENDING' ? '待传 ' : '目标 ';
  if (needsUpdate(d))
    return (
      <button
        title={(d.uploaded ? '上次确认 ' + d.uploaded.tag : '尚无上传记录') + '，点击核对'}
        onClick={edit}
        className="mt-1.5 block max-w-52 truncate rounded bg-[var(--color-warning-soft)] px-1.5 py-0.5 text-xs text-[var(--color-warning-soft-foreground)] hover:underline"
      >
        {d.uploaded ? '待更新' : '待核对'} · {d.release.tag}
      </button>
    );
  return (
    <span
      className="mt-1 block max-w-52 truncate text-xs text-[var(--color-muted-foreground)]"
      title={d.confirmed_at ? new Date(d.confirmed_at).toLocaleString('zh-CN') : undefined}
    >
      {label}
      {d.release.tag}
    </span>
  );
}
