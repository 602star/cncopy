import { sqliteReport, analyticsReport } from '@/lib/sqlite-monitor';
import { getSystemLogSinkStats, listJobHeartbeats, SETTINGS_KEYS } from '@cncopy/db';
import {
  latestProcessStats,
  observabilitySnapshot,
  readContainerMemory,
  readLatestObservabilitySample,
  readObservabilityHistory,
  readRuntimeHostInfo,
  readServiceUsage,
  sampleProcessStats,
} from '@cncopy/observability';
import { getPool } from '@/lib/db';
import { getAllSettings } from '@/lib/settings';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

const WINDOW_SECONDS: Record<string, number> = {
  '1h': 3600,
  '6h': 6 * 3600,
  '24h': 24 * 3600,
  '7d': 7 * 86_400,
  '30d': 30 * 86_400,
};

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/**
 * GET /api/observability?window=1h|6h|24h|7d|30d
 * 返回运行监控全量快照：实时进程/容器/宿主机信息、历史趋势样本、SQLite、HTTP、任务心跳与备份配置。
 */
export const GET = defineApi({
  handler: async ({ db, request }) => {
    const pool = getPool();
    const url = new URL(request.url);
    const windowKey = url.searchParams.get('window') ?? '1h';
    const windowSec = WINDOW_SECONDS[windowKey] ?? WINDOW_SECONDS['1h']!;
    const sinceSec = Math.floor(Date.now() / 1000) - windowSec;

    const [snapshot, heartbeats, allSettings] = await Promise.all([
      observabilitySnapshot(),
      listJobHeartbeats(db),
      getAllSettings(),
    ]);

    const sampleIntervalMinutes = clampInt(
      allSettings[SETTINGS_KEYS.OBSERVABILITY_SAMPLE_INTERVAL_MINUTES],
      5,
      1,
      60,
    );
    const retentionDays = clampInt(
      allSettings[SETTINGS_KEYS.OBSERVABILITY_RETENTION_DAYS],
      30,
      1,
      365,
    );
    const rawDefaultProcess = allSettings[SETTINGS_KEYS.OBSERVABILITY_DEFAULT_PROCESS];
    const defaultProcess =
      rawDefaultProcess === 'web' || rawDefaultProcess === 'both' ? rawDefaultProcess : 'admin';

    const currentProcess = latestProcessStats('admin') ?? sampleProcessStats('admin');

    return ok({
      ...snapshot,
      sqlite: sqliteReport(),
      analytics: analyticsReport(),
      sampledAt: new Date().toISOString(),
      container: readContainerMemory(),
      runtime: readRuntimeHostInfo(),
      currentProcess,
      heartbeats,
      logSink: getSystemLogSinkStats(),
      services: readServiceUsage(pool),
      config: {
        sampleIntervalMinutes,
        retentionDays,
        defaultProcess,
        window: windowKey in WINDOW_SECONDS ? windowKey : '1h',
      },
      history: {
        admin: readObservabilityHistory(pool, { service: 'admin', sinceSec }),
        web: readObservabilityHistory(pool, { service: 'web', sinceSec }),
      },
      latestSamples: {
        admin: readLatestObservabilitySample(pool, 'admin'),
        web: readLatestObservabilitySample(pool, 'web'),
      },
      backupConfig: {
        enabled: allSettings[SETTINGS_KEYS.BACKUP_ENABLED] === 'true',
        intervalHours: Number(allSettings[SETTINGS_KEYS.BACKUP_INTERVAL_HOURS] ?? 24),
        retentionDays: Number(allSettings[SETTINGS_KEYS.BACKUP_RETENTION_DAYS] ?? 14),
        fullEnabled: allSettings[SETTINGS_KEYS.FULL_BACKUP_ENABLED] === 'true',
        fullIntervalHours: Number(allSettings[SETTINGS_KEYS.FULL_BACKUP_INTERVAL_HOURS] ?? 24),
        auditRetentionDays: Number(allSettings[SETTINGS_KEYS.AUDIT_RETENTION_DAYS] ?? 90),
        downloadEventRetentionDays: Number(
          allSettings[SETTINGS_KEYS.DOWNLOAD_EVENT_RETENTION_DAYS] ?? 90,
        ),
        downloadSessionRetentionDays: Number(
          allSettings[SETTINGS_KEYS.DOWNLOAD_SESSION_RETENTION_DAYS] ?? 90,
        ),
      },
    });
  },
});
