'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Card, ConfirmDialog, Modal, Skeleton, showToast } from '@cncopy/ui';
import { PageHeader } from '../_components/PageHeader';
import { apiGet, apiPost, messageForError } from '@/lib/api-client';

interface FullBackup {
  enabled: boolean;
  intervalHours: number;
  unreadable: boolean;
  latest: { name: string; verifiedAt: string; size: number } | null;
}

interface Snapshot {
  name: string;
  size: number;
  created_at: string;
}

function formatBytes(n: number): string {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export default function OpsPage() {
  const [full, setFull] = useState<FullBackup | null>(null);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [backingUp, setBackingUp] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<Snapshot | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function load() {
    setLoading(true);
    try {
      const data = await apiGet<{ snapshots: Snapshot[]; full: FullBackup }>('/api/backup', { toast: false });
      setFull(data.full);
      setSnapshots(data.snapshots ?? []);
    } catch {
      // 错误已 toast。
    } finally {
      setLoading(false);
    }
  }

  // 首次进入页面即加载快照列表，避免需要手动刷新才显示。
  useEffect(() => {
    void load();
  }, []);

  async function createBackup() {
    setBackingUp(true);
    try {
      await apiPost('/api/backup', undefined);
      showToast('快照已生成', 'success');
      void load();
    } catch {
      // 错误已 toast。
    } finally {
      setBackingUp(false);
    }
  }

  async function confirmRestore() {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      await apiPost('/api/backup/restore', { name: restoreTarget.name });
      showToast('已从快照恢复', 'success');
      setRestoreTarget(null);
    } catch {
      // 错误已 toast。
    } finally {
      setRestoring(false);
    }
  }

  /** 导出:下载快照文件到本地(浏览器另存为)。 */
  async function downloadSnapshot(s: Snapshot) {
    try {
      const res = await fetch(`/api/backup/${encodeURIComponent(s.name)}`, { method: 'GET' });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!res.ok) {
        let msg = '导出失败';
        try {
          const b = (await res.json()) as { message?: string; error?: string };
          msg = b.message ?? b.error ?? msg;
        } catch {
          // 忽略非 JSON 错误体。
        }
        showToast(msg, 'error');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = s.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('快照已导出', 'success');
    } catch (e) {
      showToast(messageForError(e, '导出失败'), 'error');
    }
  }

  /** 导入:直接二进制流上传 .db 文件落为一条新快照（避免 FormData 整包缓冲进内存）。 */
  async function confirmImport() {
    if (!importFile) return;
    setImporting(true);
    try {
      const snapshot = await apiPost<Snapshot>('/api/backup/import', undefined, {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'x-filename': encodeURIComponent(importFile.name),
        },
        body: importFile,
      });
      showToast(`快照已导入:${snapshot?.name ?? '完成'}`, 'success');
      setImportOpen(false);
      setImportFile(null);
      void load();
    } catch {
      // 错误已 toast。
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="运维"
        description="数据库快照与完整备份"
        actions={<Button onClick={() => void load()}>刷新</Button>}
      />

      {full && (
        <Card className="mb-6">
          <h2 className="text-sm font-semibold">完整备份</h2>
          <p className="mt-1 text-sm">
            {full.enabled ? `每 ${full.intervalHours} 小时自动备份` : '未开启定时完整备份'}
            {' · '}<a className="underline" href="/settings">备份设置</a>
          </p>
          <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
            {full.unreadable ? '无法读取完整备份目录，请检查目录权限。' : full.latest
              ? `最近通过恢复演练的备份为 ${full.latest.name}（${formatBytes(full.latest.size)}），校验于 ${new Date(full.latest.verifiedAt).toLocaleString('zh-CN')}。`
              : '暂无通过恢复演练的完整备份。'}
            {' '}完整恢复需在宿主机运行 deploy/scripts/restore.sh。
          </p>
        </Card>
      )}

      <Card className="mb-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-foreground)]">数据库快照</h2>
            <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">在线快照仅包含数据库。站点内容和上传文件请使用完整备份。</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}>导入快照</Button>
            <Button loading={backingUp} onClick={() => void createBackup()}>立即备份</Button>
          </div>
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-sm font-semibold text-[var(--color-muted-foreground)]">快照列表 ({snapshots.length})</h2>
        {loading ? (
          <div className="space-y-2 py-8" aria-busy="true">{Array.from({ length: 4 }).map((_, i) => (<Skeleton key={i} variant="rect" height="2.5rem" />))}</div>
        ) : snapshots.length === 0 ? (
          <p className="py-8 text-center text-[var(--color-muted-foreground)]">暂无快照，点击「立即备份」生成第一个快照</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)]">
                <tr>
                  <th className="pb-2 pr-4 font-medium text-[var(--color-muted-foreground)]">文件名</th>
                  <th className="pb-2 pr-4 font-medium text-[var(--color-muted-foreground)]">大小</th>
                  <th className="pb-2 pr-4 font-medium text-[var(--color-muted-foreground)]">创建时间</th>
                  <th className="pb-2 font-medium text-[var(--color-muted-foreground)]">操作</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.name} className="border-b border-[var(--color-border)] last:border-0">
                    <td className="py-2 pr-4 font-mono text-xs text-[var(--color-foreground)]">{s.name}</td>
                    <td className="py-2 pr-4 text-[var(--color-muted-foreground)]">{formatBytes(s.size)}</td>
                    <td className="py-2 pr-4 text-xs text-[var(--color-muted-foreground)]">{new Date(s.created_at).toLocaleString('zh-CN')}</td>
                    <td className="py-2">
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => void downloadSnapshot(s)}>导出</Button>
                        <Button size="sm" variant="secondary" onClick={() => setRestoreTarget(s)}>恢复</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={!!restoreTarget}
        title="从快照恢复"
        message={restoreTarget ? `确定从快照「${restoreTarget.name}」恢复数据库吗?恢复会覆盖当前数据,期间请避免并发操作。` : ''}
        confirmText="恢复"
        loading={restoring}
        onConfirm={() => void confirmRestore()}
        onCancel={() => setRestoreTarget(null)}
      />

      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          setImportFile(null);
        }}
        title="导入快照"
        description="上传一个快照 .db 文件,校验通过后会作为新快照出现在列表中,不会自动恢复。"
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">快照文件(.db)</label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".db,application/octet-stream"
              onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-[var(--color-muted-foreground)]"
            />
          </div>
          {importFile && (
            <div className="rounded-md border border-[var(--color-border)] bg-[var(--color-background)] p-3 text-sm">
              <p className="font-medium text-[var(--color-foreground)]">{importFile.name}</p>
              <p className="mt-1 text-xs text-[var(--color-muted-foreground)]">大小:{formatBytes(importFile.size)}</p>
            </div>
          )}
          <div className="flex justify-end gap-3">
            <Button
              variant="ghost"
              onClick={() => {
                setImportOpen(false);
                setImportFile(null);
              }}
            >
              取消
            </Button>
            <Button disabled={!importFile} loading={importing} onClick={() => void confirmImport()}>
              导入
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
