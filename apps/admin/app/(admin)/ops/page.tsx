'use client';

import { useState } from 'react';
import { Button, Card, ConfirmDialog, showToast } from '@cncopy/ui';
import { apiGet, apiPost } from '@/lib/api-client';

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
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [backingUp, setBackingUp] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<Snapshot | null>(null);
  const [restoring, setRestoring] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const data = await apiGet<{ snapshots: Snapshot[] }>('/api/backup', { toast: false });
      setSnapshots(data.snapshots ?? []);
    } catch {
      // 错误已 toast。
    } finally {
      setLoading(false);
    }
  }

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

  return (
    <div className="animate-fade-in">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">运维</h1>
          <p className="mt-1 text-sm text-gray-500">数据库在线备份与恢复</p>
        </div>
        <Button onClick={() => void load()}>刷新</Button>
      </div>

      <Card className="mb-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-gray-900">数据库快照</h2>
            <p className="mt-1 text-xs text-gray-500">使用 SQLite 在线备份(WAL 一致快照)</p>
          </div>
          <Button loading={backingUp} onClick={() => void createBackup()}>立即备份</Button>
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-sm font-semibold text-gray-700">快照列表 ({snapshots.length})</h2>
        {loading ? (
          <p className="py-8 text-center text-gray-500">加载中…</p>
        ) : snapshots.length === 0 ? (
          <p className="py-8 text-center text-gray-500">暂无快照，点击「立即备份」生成第一个快照</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200">
                <tr>
                  <th className="pb-2 pr-4 font-medium text-gray-500">文件名</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">大小</th>
                  <th className="pb-2 pr-4 font-medium text-gray-500">创建时间</th>
                  <th className="pb-2 font-medium text-gray-500">操作</th>
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.name} className="border-b border-gray-100 last:border-0">
                    <td className="py-2 pr-4 font-mono text-xs text-gray-800">{s.name}</td>
                    <td className="py-2 pr-4 text-gray-600">{formatBytes(s.size)}</td>
                    <td className="py-2 pr-4 text-xs text-gray-500">{new Date(s.created_at).toLocaleString('zh-CN')}</td>
                    <td className="py-2">
                      <Button size="sm" variant="outline" onClick={() => setRestoreTarget(s)}>恢复</Button>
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
    </div>
  );
}
