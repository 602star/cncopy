import { existsSync, readFileSync } from 'node:fs';

export type ContainerMemorySource = 'cgroup_v2' | 'cgroup_v1' | 'unavailable';

export interface ContainerMemoryInfo {
  source: ContainerMemorySource;
  usedBytes: number | null;
  limitBytes: number | null;
  /** 未设置容器内存限额（如 memory.max=max）时必须为 null，绝不用宿主机内存伪造百分比。 */
  usagePercent: number | null;
  sampledAt: string;
}

const UNLIMITED_V1_THRESHOLD = 1e15; // ~1 PiB，cgroup v1 无限制时通常为极大值

function readPositiveInt(filePath: string): number | null {
  try {
    if (!existsSync(filePath)) return null;
    const raw = readFileSync(filePath, 'utf8').trim();
    if (!raw || raw === 'max') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

/**
 * 读取当前容器自身 cgroup v2 / v1 内存用量与限额（零额外进程，不访问 docker.sock）。
 * 非 Linux 或无权限环境返回 source='unavailable' 与全 null，绝不伪造 0。
 */
export function readContainerMemory(): ContainerMemoryInfo {
  const sampledAt = new Date().toISOString();

  // cgroup v2
  const v2Current = '/sys/fs/cgroup/memory.current';
  if (existsSync(v2Current)) {
    const usedBytes = readPositiveInt(v2Current);
    const limitBytes = readPositiveInt('/sys/fs/cgroup/memory.max');
    const usagePercent =
      usedBytes !== null && limitBytes !== null && limitBytes > 0
        ? Math.round((usedBytes / limitBytes) * 1000) / 10
        : null;
    return { source: 'cgroup_v2', usedBytes, limitBytes, usagePercent, sampledAt };
  }

  // cgroup v1
  const v1Current = '/sys/fs/cgroup/memory/memory.usage_in_bytes';
  if (existsSync(v1Current)) {
    const usedBytes = readPositiveInt(v1Current);
    const rawLimit = readPositiveInt('/sys/fs/cgroup/memory/memory.limit_in_bytes');
    const limitBytes = rawLimit !== null && rawLimit < UNLIMITED_V1_THRESHOLD ? rawLimit : null;
    const usagePercent =
      usedBytes !== null && limitBytes !== null && limitBytes > 0
        ? Math.round((usedBytes / limitBytes) * 1000) / 10
        : null;
    return { source: 'cgroup_v1', usedBytes, limitBytes, usagePercent, sampledAt };
  }

  return {
    source: 'unavailable',
    usedBytes: null,
    limitBytes: null,
    usagePercent: null,
    sampledAt,
  };
}
