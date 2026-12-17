import { showToast } from '@cncopy/ui';
import { apiGet, useApi } from '@/lib/api-client';
import { copyText } from '@/lib/clipboard';
import { formatBytes } from '@/lib/presentation';

interface UploadReference {
  changes?: { provider: string; previous: string | null; name: string; change: string }[];
  release: { id: number; tag: string; prerelease: boolean } | null;
  files: { id: number; name: string; size: number; github_url: string | null }[];
}

export function UploadFiles({
  projectId,
  expanded = false,
}: {
  projectId: number;
  expanded?: boolean;
}) {
  const { data, loading, error, reload } = useApi<UploadReference>(
    () => apiGet('/api/pan-distributions/files?project_id=' + projectId, { toast: false }),
    [projectId],
  );
  const link = 'shrink-0 text-[var(--color-primary)] hover:underline';
  const box = 'rounded-[var(--radius)] bg-[var(--color-background)] px-4 py-3 text-sm';
  if (loading) return <p className={box}>正在查找公开版本…</p>;
  if (error)
    return (
      <p className={box}>
        无法加载文件清单，仍可填写分享链接。{' '}
        <button type="button" className={link} onClick={() => void reload()}>
          重试
        </button>
      </p>
    );
  if (!data?.release) return <p className={box}>暂无公开版本，可先登记项目网盘。</p>;
  const { release, files } = data;
  return (
    <details open={expanded} className={box}>
      <summary className="cursor-pointer break-all font-medium">
        上传参考 · {release.tag} {release.prerelease && '（预发布）'} · {files.length} 个文件
      </summary>
      {!!data.changes?.length && (
        <details className="my-2">
          <summary>按渠道核对文件差异（{data.changes.length}）</summary>
          <div className="max-h-40 overflow-auto">
            {data.changes.map((d, i) => (
              <p key={i}>
                {d.provider} · {d.previous ?? '未确认'} → {release.tag} · {d.change} {d.name}
              </p>
            ))}
          </div>
        </details>
      )}
      <div className="mt-2 max-h-44 divide-y divide-[var(--color-border)] overflow-y-auto">
        {files.map((file) => (
          <div className="flex flex-wrap items-center gap-2 py-2 text-xs" key={file.id}>
            <span className="min-w-32 flex-1 select-all break-all">{file.name}</span>
            <span className="text-[var(--color-muted-foreground)]">{formatBytes(file.size)}</span>
            <button
              type="button"
              className={link}
              onClick={async () => {
                if (await copyText(file.name)) showToast('已复制文件名', 'success');
                else showToast('复制失败，请选中文件名手动复制', 'error');
              }}
            >
              复制文件名
            </button>
            {file.github_url && (
              <a className={link} href={file.github_url} target="_blank" rel="noopener noreferrer">
                GitHub 下载 ↗
              </a>
            )}
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between gap-2 text-xs text-[var(--color-muted-foreground)]">
        {files.length ? '分享链接按项目保存，请核对上传的文件版本。' : '此版本暂无可供上传的文件。'}
        <a
          href={'/releases?release=' + release.id}
          target="_blank"
          rel="noopener noreferrer"
          className={link}
        >
          版本详情 ↗
        </a>
      </div>
    </details>
  );
}
