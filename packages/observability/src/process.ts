/**
 * 进程级默认指标（CPU / 内存 / 事件循环延迟 / GC / 句柄数等）。
 *
 * 通过 prom-client 的 `collectDefaultMetrics` 挂到进程 registry 上，
 * 一次装配即可获得 20+ 个标准 Node 指标。这补齐了观测面上最大的空白：
 * better-sqlite3 是同步单连接，慢查询会直接阻塞事件循环，
 * `nodejs_eventloop_lag_seconds` 正是这一受害的直接信号。
 *
 * 只在首次调用时启用（幂等），避免 Next.js 热重载下重复注册。
 *
 * 另有一份「结构化进程占用快照」（ProcessStats）：Prometheus 用 /metrics 文本，
 * 而后台页面需要的是数字本身，不该去反解析指标文本。两者由同一采样器产出，
 * 保证页面看到的与 Grafana 看到的同源。
 */
import {
  arch,
  availableParallelism,
  cpus,
  freemem,
  hostname,
  loadavg,
  platform,
  totalmem,
} from 'node:os';
import {
  monitorEventLoopDelay,
  performance,
  type EventLoopUtilization,
  type IntervalHistogram,
} from 'node:perf_hooks';
import { collectDefaultMetrics, Gauge } from 'prom-client';
import { getRegistry, registerOrReuse } from './registry';

const g = globalThis as unknown as {
  __cncopyDefaultMetricsStarted?: boolean;
};

let started = false;

/** 幂等启用进程默认指标。返回是否本次真正启动（false=已启动过）。 */
export function enableDefaultMetrics(): boolean {
  if (started || g.__cncopyDefaultMetricsStarted) return false;
  started = true;
  g.__cncopyDefaultMetricsStarted = true;
  collectDefaultMetrics({ register: getRegistry() });
  return true;
}

// ── 结构化进程占用快照 ────────────────────────────────────────────────

/** 进程 CPU 占用率（采样窗口内，按核心数归一为 0-100）。 */
const processCpuPercent = registerOrReuse<Gauge>(
  'cncopy_process_cpu_percent',
  () =>
    new Gauge({
      name: 'cncopy_process_cpu_percent',
      help: 'Process CPU usage over the last sample window, normalised by CPU cores (0-100).',
      labelNames: ['service'] as const,
    }),
);

/** 一次进程占用快照。字段取不到时为 null，绝不用 0 冒充「占用为零」。 */
export interface ProcessStats {
  pid: number;
  /** 采样窗口内 CPU 占用率 0-100（按核心数归一）；null=首采未完成。 */
  cpuPercent: number | null;
  /** 采样窗口内单核基准 CPU 占用率（未除以核数，100%=跑满 1 核）；null=首采未完成。 */
  cpuSingleCorePercent: number | null;
  /** 常驻内存 RSS 字节数。 */
  rssBytes: number | null;
  /** V8 堆已用字节数。 */
  heapUsedBytes: number | null;
  /** V8 堆总字节数。 */
  heapTotalBytes: number | null;
  /** V8 堆外 C++ 对象内存（external）字节数。 */
  externalBytes: number | null;
  /** ArrayBuffers 字节数。 */
  arrayBuffersBytes: number | null;
  /** 事件循环延迟均值（毫秒）。 */
  eventLoopLagMs: number | null;
  /** 事件循环延迟 P95（毫秒）。 */
  eventLoopLagP95Ms: number | null;
  /** 事件循环延迟 P99（毫秒）。P99 才是同步查询卡顿的直接信号。 */
  eventLoopLagP99Ms: number | null;
  /** 事件循环利用率 ELU（0-100%）。 */
  eventLoopUtilization: number | null;
  /** 进程运行时长（秒）。 */
  uptimeSeconds: number;
  /** Node 版本（如 v24.x.x）。 */
  nodeVersion: string | null;
  /** CPU 归一化所用的核心数。 */
  cores: number;
}

/** 运行时与宿主机静态/动态信息快照。 */
export interface RuntimeHostInfo {
  nodeVersion: string;
  platform: string;
  arch: string;
  hostname: string;
  nodeEnv: string;
  startedAt: string;
  cpuCores: number;
  cpuModel: string | null;
  loadAvg: [number, number, number];
  hostMemTotalBytes: number;
  hostMemUsedBytes: number;
  hostMemFreeBytes: number;
  hostMemUsagePercent: number;
}

export function readRuntimeHostInfo(): RuntimeHostInfo {
  const cpuList = (() => {
    try {
      return cpus();
    } catch {
      return [];
    }
  })();
  const total = totalmem();
  const free = freemem();
  const used = Math.max(0, total - free);
  const usagePct = total > 0 ? Math.round((used / total) * 1000) / 10 : 0;
  const avg = loadavg();
  return {
    nodeVersion: process.version,
    platform: platform(),
    arch: arch(),
    hostname: hostname(),
    nodeEnv: process.env.NODE_ENV || 'development',
    startedAt: new Date(Date.now() - Math.floor(process.uptime() * 1000)).toISOString(),
    cpuCores: coreCount(),
    cpuModel: cpuList[0]?.model?.trim() || null,
    loadAvg: [
      Math.round((avg[0] ?? 0) * 100) / 100,
      Math.round((avg[1] ?? 0) * 100) / 100,
      Math.round((avg[2] ?? 0) * 100) / 100,
    ],
    hostMemTotalBytes: total,
    hostMemUsedBytes: used,
    hostMemFreeBytes: free,
    hostMemUsagePercent: usagePct,
  };
}

/** 采样间隔（毫秒）。默认 15s（可由 OBSERVABILITY_PROCESS_SAMPLE_MS 覆盖），降低 SQLite 写放大。 */
const PROCESS_SAMPLE_INTERVAL_MS = (() => {
  const raw = Number(process.env.OBSERVABILITY_PROCESS_SAMPLE_MS);
  return Number.isFinite(raw) && raw >= 1_000 ? raw : 15_000;
})();

/** 归一化用的核心数：优先 availableParallelism（尊重 cgroup/亲和性限制）。 */
function coreCount(): number {
  try {
    const n = availableParallelism();
    if (Number.isFinite(n) && n > 0) return n;
  } catch {
    // 老版本 Node 无此 API，回退到逻辑核数。
  }
  try {
    const n = cpus().length;
    if (Number.isFinite(n) && n > 0) return n;
  } catch {
    // 容器内 cpus() 可能抛错。
  }
  return 1;
}

let prevCpu: { user: number; system: number; at: number } | null = null;
let prevElu: EventLoopUtilization | null = null;
let lagHistogram: IntervalHistogram | null = null;
let samplerTimer: ReturnType<typeof setInterval> | null = null;
const latest = new Map<string, ProcessStats>();

/**
 * 采样 CPU 占用率（同时返回按核数归一与单核基准两个口径）。
 * 首次调用只填充基准，返回 null（增量需要一个窗口）。
 */
function sampleCpu(): { normalized: number | null; singleCore: number | null } {
  let usage: NodeJS.CpuUsage;
  try {
    usage = process.cpuUsage();
  } catch {
    return { normalized: null, singleCore: null };
  }
  const at = Date.now();
  const cores = coreCount();

  if (!prevCpu) {
    prevCpu = { user: usage.user, system: usage.system, at };
    return { normalized: null, singleCore: null };
  }

  const deltaCpuUs = usage.user - prevCpu.user + (usage.system - prevCpu.system);
  const deltaWallUs = (at - prevCpu.at) * 1000;
  prevCpu = { user: usage.user, system: usage.system, at };

  if (deltaWallUs <= 0) return { normalized: null, singleCore: null };
  const singleCore = Math.max(0, (Math.max(0, deltaCpuUs) / deltaWallUs) * 100);
  const normalized = Math.min(100, Math.max(0, singleCore / cores));
  return {
    normalized: Math.round(normalized * 100) / 100,
    singleCore: Math.round(singleCore * 100) / 100,
  };
}

function sampleEluPercent(): number | null {
  try {
    const current = performance.eventLoopUtilization();
    if (!prevElu) {
      prevElu = current;
      return null;
    }
    const diff = performance.eventLoopUtilization(current, prevElu);
    prevElu = current;
    if (!Number.isFinite(diff.utilization)) return null;
    return Math.round(Math.min(100, Math.max(0, diff.utilization * 100)) * 10) / 10;
  } catch {
    return null;
  }
}

/** 惰性启用事件循环延迟直方图（与 prom-client 的默认指标各自独立计量）。 */
function ensureLagHistogram(): IntervalHistogram | null {
  if (lagHistogram) return lagHistogram;
  try {
    const h = monitorEventLoopDelay({ resolution: 10 });
    h.enable();
    lagHistogram = h;
  } catch {
    // 平台不支持时不阻塞其余指标。
  }
  return lagHistogram;
}

/**
 * 立即采样一次并更新缓存 + gauge，返回本次快照。
 * 由后台采样循环调用；请求路径请用 latestProcessStats() 读缓存。
 */
export function sampleProcessStats(service: string): ProcessStats {
  const cores = coreCount();
  const { normalized: cpuPercent, singleCore: cpuSingleCorePercent } = sampleCpu();
  const eventLoopUtilization = sampleEluPercent();

  let rssBytes: number | null = null;
  let heapUsedBytes: number | null = null;
  let heapTotalBytes: number | null = null;
  let externalBytes: number | null = null;
  let arrayBuffersBytes: number | null = null;
  try {
    const mem = process.memoryUsage();
    rssBytes = Number.isFinite(mem.rss) ? mem.rss : null;
    heapUsedBytes = Number.isFinite(mem.heapUsed) ? mem.heapUsed : null;
    heapTotalBytes = Number.isFinite(mem.heapTotal) ? mem.heapTotal : null;
    externalBytes = Number.isFinite(mem.external) ? mem.external : null;
    arrayBuffersBytes = Number.isFinite(mem.arrayBuffers) ? mem.arrayBuffers : null;
  } catch {
    // 取不到内存时保持 null。
  }

  let eventLoopLagMs: number | null = null;
  let eventLoopLagP95Ms: number | null = null;
  let eventLoopLagP99Ms: number | null = null;
  const h = ensureLagHistogram();
  if (h) {
    const meanMs = h.mean / 1e6;
    const p95Ms = h.percentile(95) / 1e6;
    const p99Ms = h.percentile(99) / 1e6;
    if (Number.isFinite(meanMs)) eventLoopLagMs = Math.round(meanMs * 100) / 100;
    if (Number.isFinite(p95Ms)) eventLoopLagP95Ms = Math.round(p95Ms * 100) / 100;
    if (Number.isFinite(p99Ms)) eventLoopLagP99Ms = Math.round(p99Ms * 100) / 100;
    // 直方图累计自 enable() 起的全部样本，不重置的话 mean 会退化成「进程生命周期
    // 均值」——启动时的一次尖峰几天后仍在拉高读数。每次读完重置，使读数与 CPU 一样
    // 只反映最近一个采样窗口（prom-client 的默认指标也是同样做法）。
    h.reset();
  }

  const stats: ProcessStats = {
    pid: process.pid,
    cpuPercent,
    cpuSingleCorePercent,
    rssBytes,
    heapUsedBytes,
    heapTotalBytes,
    externalBytes,
    arrayBuffersBytes,
    eventLoopLagMs,
    eventLoopLagP95Ms,
    eventLoopLagP99Ms,
    eventLoopUtilization,
    uptimeSeconds: process.uptime(),
    nodeVersion: process.version ?? null,
    cores,
  };

  latest.set(service, stats);
  // CPU 首采未完成时不写 gauge，避免把「未知」画成 0%。
  if (cpuPercent !== null) processCpuPercent.set({ service }, cpuPercent);
  return stats;
}

/** 读取最近一次快照；采样器未启动时返回 null。 */
export function latestProcessStats(service: string): ProcessStats | null {
  return latest.get(service) ?? null;
}

/**
 * 启动进程占用采样循环（幂等）。默认 5s 一次：
 * 只做几次内存读取，开销可忽略，但能让「当前占用」足够新鲜。
 *
 * onSample 在**第二个样本起**回调（首个样本只填充基准，尚无采样窗口，
 * 此时发布会把「尚未测量」写成 NULL，让页面先显示一段「—」）。
 * intervalMs 仅供测试注入，生产不要覆盖。
 */
export function startProcessSampler(
  service: string,
  onSample?: (stats: ProcessStats) => void,
  intervalMs: number = PROCESS_SAMPLE_INTERVAL_MS,
): void {
  if (samplerTimer) return;
  sampleProcessStats(service); // 先采一轮，填充 CPU 基准
  samplerTimer = setInterval(() => {
    const stats = sampleProcessStats(service);
    if (stats.cpuPercent === null) return; // 窗口未建立，暂不对外发布
    try {
      onSample?.(stats);
    } catch {
      // 上报失败不能拖垮采样循环。
    }
  }, intervalMs);
  samplerTimer.unref?.(); // 不阻止进程退出
}

/** 停止采样循环（测试用）。 */
export function stopProcessSampler(): void {
  if (samplerTimer) clearInterval(samplerTimer);
  samplerTimer = null;
}
