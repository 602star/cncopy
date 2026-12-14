'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { showToast } from '@cncopy/ui';
import type {
  CheckUpdateResult,
  InstalledVersionInfo,
  UpdateRuntimeState,
  VersionInfo,
} from '@cncopy/updater';

const ACTIVE_STATUSES = new Set([
  'downloading',
  'verifying',
  'extracting',
  'backing_up',
  'migrating',
  'switching',
  'restarting',
]);

export default function SystemUpdatesPage() {
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null);
  const [checkResult, setCheckResult] = useState<CheckUpdateResult | null>(null);
  const [installed, setInstalled] = useState<InstalledVersionInfo[]>([]);
  const [runtimeState, setRuntimeState] = useState<UpdateRuntimeState | null>(null);
  const [checking, setChecking] = useState(false);
  const [acting, setActing] = useState(false);
  const [waitingRestartTarget, setWaitingRestartTarget] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadLocal = useCallback(async () => {
    const [verRes, statusRes] = await Promise.all([
      fetch('/api/updates/versions'),
      fetch('/api/updates/status'),
    ]);
    if (verRes.ok) {
      const data = await verRes.json();
      setVersionInfo(data.current);
      setInstalled(data.versions ?? []);
    }
    if (statusRes.ok) {
      const data = await statusRes.json();
      setRuntimeState(data.state);
      if (data.state?.task?.status === 'restarting') {
        setWaitingRestartTarget(data.state.task.targetVersion);
      }
    }
  }, []);

  const checkUpdates = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/updates/check');
      const data = await res.json();
      if (!res.ok) {
        showToast(data.message || data.error || '检查更新失败', 'error');
        return;
      }
      setCheckResult(data);
    } catch {
      showToast('检查更新请求失败', 'error');
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadLocal();
    void checkUpdates();
  }, [loadLocal, checkUpdates]);

  // 轮询任务进度或等待容器重启恢复
  useEffect(() => {
    const taskStatus = runtimeState?.task?.status;
    const shouldPoll = Boolean(waitingRestartTarget) || (taskStatus && ACTIVE_STATUSES.has(taskStatus));
    if (!shouldPoll) {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }

    pollRef.current = setInterval(async () => {
      try {
        if (waitingRestartTarget) {
          const status = await fetch('/api/updates/status', { cache: 'no-store' });
          if (status.ok) {
            const { state, version } = await status.json();
            if (state.task?.status === 'failed') {
              setWaitingRestartTarget(null);
              showToast(state.task.error || '启动失败', 'error');
              await loadLocal();
            } else if (state.task?.status === 'completed' && version.version === waitingRestartTarget) {
              setWaitingRestartTarget(null);
              showToast(`服务已重启并运行在 v${version.version}`, 'success');
              await loadLocal();
              await checkUpdates();
            }
          }
          return;
        }
        const sRes = await fetch('/api/updates/status', { cache: 'no-store' });
        if (sRes.ok) {
          const data = await sRes.json();
          setRuntimeState(data.state);
          if (data.state?.task?.status === 'restarting') {
            setWaitingRestartTarget(data.state.task.targetVersion);
          } else if (data.state?.task?.status === 'failed') {
            showToast(data.state.task.error || '更新失败', 'error');
            await loadLocal();
          }
        }
      } catch {
        // 重启期间连接暂时断开属正常现象，继续轮询
      }
    }, 2000);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [runtimeState?.task?.status, waitingRestartTarget, loadLocal, checkUpdates]);

  async function handleApplyUpdate() {
    if (!checkResult?.latestVersion) return;
    const confirmed = window.confirm(
      `确认立即更新到 v${checkResult.latestVersion} 吗？\n系统将自动备份 SQLite 数据库、执行迁移并重启服务（约中断数秒）。`,
    );
    if (!confirmed) return;

    setActing(true);
    try {
      const res = await fetch('/api/updates/apply', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version: checkResult.latestVersion }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.message || data.error || '启动更新失败', 'error');
        return;
      }
      showToast(`已启动更新任务：v${checkResult.latestVersion}`, 'success');
      await loadLocal();
    } finally {
      setActing(false);
    }
  }

  async function handleRollback(targetVersion: string, dirName: string) {
    const confirmed = window.confirm(
      `确认回滚到历史版本 v${targetVersion} 吗？\n若新版本曾升级数据库结构，请确认其向前兼容或提前准备快照恢复。`,
    );
    if (!confirmed) return;

    setActing(true);
    try {
      const res = await fetch('/api/updates/rollback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version: dirName }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.message || data.error || '回滚失败', 'error');
        return;
      }
      setWaitingRestartTarget(targetVersion);
      showToast(`正在回滚到 v${targetVersion} 并重启服务…`, 'success');
      await loadLocal();
    } finally {
      setActing(false);
    }
  }

  async function handleRestart() {
    const confirmed = window.confirm('确认重启服务吗？所有容器将优雅退出并由 Docker 自动拉起。');
    if (!confirmed) return;

    setActing(true);
    try {
      const res = await fetch('/api/system/restart', { method: 'POST' });
      if (!res.ok) {
        showToast('触发重启失败', 'error');
        return;
      }
      showToast('已发送重启信号，等待服务恢复…', 'success');
    } finally {
      setActing(false);
    }
  }

  const task = runtimeState?.task;
  const isBusy = Boolean(
    acting || waitingRestartTarget || (task && ACTIVE_STATUSES.has(task.status)),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--color-foreground)]">系统更新</h1>
          <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">
            通过 GitHub Release 签名包在线检查更新、自动备份迁移、原子切换与回滚。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void checkUpdates()}
            disabled={checking || isBusy}
            className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-1.5 text-sm font-medium text-[var(--color-foreground)] hover:bg-[var(--color-border)] disabled:opacity-50"
          >
            {checking ? '检查中…' : '检查更新'}
          </button>
          <button
            type="button"
            onClick={() => void handleRestart()}
            disabled={isBusy}
            className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-1.5 text-sm font-medium text-[var(--color-foreground)] hover:bg-[var(--color-border)] disabled:opacity-50"
          >
            重启服务
          </button>
        </div>
      </div>

      {versionInfo?.autoRolledBackFrom && (
        <div className="rounded-[var(--radius)] border border-[var(--color-warning)] bg-[var(--color-warning-soft)] p-4 text-sm text-[var(--color-warning-soft-foreground)]">
          检测到上一次更新至 <strong className="font-data">v{versionInfo.autoRolledBackFrom}</strong>{' '}
          启动异常，启动器已自动回滚至当前稳定版本 <strong className="font-data">v{versionInfo.version}</strong>。
        </div>
      )}

      {/* 当前状态 + 远程更新卡片 */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
          <h2 className="text-sm font-semibold text-[var(--color-muted-foreground)]">当前运行环境</h2>
          <dl className="mt-4 space-y-2.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-[var(--color-muted-foreground)]">当前版本</dt>
              <dd className="font-data font-semibold text-[var(--color-foreground)]">
                v{versionInfo?.version ?? '—'}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--color-muted-foreground)]">构建提交</dt>
              <dd className="font-data text-[var(--color-foreground)]">{versionInfo?.commit ?? '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--color-muted-foreground)]">目标平台</dt>
              <dd className="font-data text-[var(--color-foreground)]">{versionInfo?.platform ?? '—'}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[var(--color-muted-foreground)]">持久化运行时</dt>
              <dd className="font-data text-[var(--color-foreground)]">
                {versionInfo?.runtimeManaged ? '已挂载（支持在线切换）' : '未挂载（仅镜像模式）'}
              </dd>
            </div>
          </dl>
        </section>

        <section className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
          <h2 className="text-sm font-semibold text-[var(--color-muted-foreground)]">最新版本检测</h2>
          {!checkResult ? (
            <p className="mt-4 text-sm text-[var(--color-muted-foreground)]">正在检测…</p>
          ) : !checkResult.configured ? (
            <p className="mt-4 text-sm text-[var(--color-muted-foreground)]">
              {checkResult.reason || '未配置更新源（UPDATE_GITHUB_REPO）。'}
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-data text-lg font-bold text-[var(--color-foreground)]">
                  {checkResult.latestVersion ? `v${checkResult.latestVersion}` : '暂无发布'}
                </span>
                {checkResult.updateAvailable ? (
                  <span className="rounded bg-[var(--color-info-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-primary)]">
                    可更新
                  </span>
                ) : (
                  <span className="rounded bg-[var(--color-success-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--color-success-soft-foreground)]">
                    已是最新
                  </span>
                )}
              </div>

              {checkResult.notes && (
                <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded border border-[var(--color-border)] bg-[var(--color-background)] p-2.5 text-xs text-[var(--color-muted-foreground)]">
                  {checkResult.notes}
                </pre>
              )}

              {checkResult.updateAvailable && !checkResult.requiresManualAction && (
                <button
                  type="button"
                  onClick={() => void handleApplyUpdate()}
                  disabled={isBusy}
                  className="w-full rounded-[var(--radius)] bg-[var(--color-primary)] px-4 py-2 text-sm font-semibold text-[var(--color-primary-foreground)] hover:opacity-90 disabled:opacity-50"
                >
                  {isBusy ? '正在执行更新…' : `一键更新到 v${checkResult.latestVersion}`}
                </button>
              )}
            </div>
          )}
        </section>
      </div>

      {/* 更新进度条 */}
      {task && (
        <section className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
          <div className="flex items-center justify-between text-sm">
            <span className="font-semibold text-[var(--color-foreground)]">
              最近任务：{task.action === 'rollback' ? '回滚' : '更新'} → v{task.targetVersion}
            </span>
            <span className="font-data text-xs text-[var(--color-muted-foreground)]">
              {task.status} ({task.progress}%)
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--color-border)]">
            <div
              className="h-full bg-[var(--color-primary)] transition-all"
              style={{ width: `${Math.min(100, Math.max(0, task.progress))}%` }}
            />
          </div>
          <p className="mt-2 text-sm text-[var(--color-muted-foreground)]">{task.message}</p>
          {task.backupPath && (
            <p className="mt-1 font-data text-xs text-[var(--color-muted-foreground)]">
              更新前快照：{task.backupPath}
            </p>
          )}
        </section>
      )}

      {/* 本地已安装版本与回滚 */}
      <section className="rounded-[var(--radius)] border border-[var(--color-border)] bg-[var(--color-card-background)] p-5">
        <h2 className="text-sm font-semibold text-[var(--color-foreground)]">
          本地持久化版本（最多保留最近 3 个）
        </h2>
        {installed.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--color-muted-foreground)]">
            当前未检测到持久化版本目录（本地开发模式或尚未挂载 `/app/runtime`）。
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[var(--color-border)] text-xs text-[var(--color-muted-foreground)]">
                <tr>
                  <th className="py-2 pr-4">版本</th>
                  <th className="py-2 pr-4">组件</th>
                  <th className="py-2 pr-4">状态</th>
                  <th className="py-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {installed.map((item) => (
                  <tr key={item.dirName}>
                    <td className="py-2.5 pr-4 font-data font-medium">v{item.version}</td>
                    <td className="py-2.5 pr-4 font-data text-xs text-[var(--color-muted-foreground)]">
                      {[
                        item.hasAdmin && 'admin',
                        item.hasWeb && 'web',
                        item.hasGateway && 'gateway',
                      ]
                        .filter(Boolean)
                        .join(' / ')}
                    </td>
                    <td className="py-2.5 pr-4 text-xs">
                      {item.isCurrent ? (
                        <span className="rounded bg-[var(--color-success-soft)] px-2 py-0.5 font-semibold text-[var(--color-success-soft-foreground)]">
                          当前运行
                        </span>
                      ) : item.isPrevious ? (
                        <span className="rounded bg-[var(--color-info-soft)] px-2 py-0.5 font-medium text-[var(--color-primary)]">
                          上一版本
                        </span>
                      ) : (
                        <span className="text-[var(--color-muted-foreground)]">已缓存</span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      {!item.isCurrent && (
                        <button
                          type="button"
                          onClick={() => void handleRollback(item.version, item.dirName)}
                          disabled={isBusy}
                          className="rounded border border-[var(--color-border)] px-2.5 py-1 text-xs font-medium text-[var(--color-foreground)] hover:bg-[var(--color-border)] disabled:opacity-50"
                        >
                          回滚到此版本
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
