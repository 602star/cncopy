interface SyncSnapshot {
  github_owner: string | null;
  github_repo: string | null;
  sync_status: string | null;
  consecutive_failures: number | null;
  last_sync_at: Date | string | null;
  next_sync_at: Date | string | null;
}

// 计划任务允许 30 分钟延迟。旧项目没有下次调度时间时，沿用 48 小时巡检阈值。
export function syncHealth(p: SyncSnapshot, now = Date.now()) {
  if (!p.github_owner || !p.github_repo) return '未配置仓库';
  if (p.sync_status === 'error' || (p.consecutive_failures ?? 0) > 0) return '同步失败';
  if (!p.last_sync_at) return '尚未同步';
  const deadline = p.next_sync_at
    ? +new Date(p.next_sync_at) + 30 * 60_000
    : +new Date(p.last_sync_at) + 48 * 3600_000;
  return now > deadline ? '同步延迟' : '同步正常';
}
