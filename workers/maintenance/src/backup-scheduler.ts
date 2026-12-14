import {
  eq,
  obsJobHeartbeats,
  recordJobFinish,
  recordJobStart,
  settings,
  SETTINGS_KEYS,
  type Db,
} from '@cncopy/db';
import { createLogger } from '@cncopy/shared';
import {
  fullBackupSettings,
  runFullBackupTask,
  verifiedBackups,
  BACKUP_TIMEOUT_MS,
  BACKUP_TIMEOUT_MESSAGE,
} from './full-backup';

const logger = createLogger('backup-scheduler');
const job = 'full-backup';
export const BACKUP_POLL_MS = 300_000;
const grace = BACKUP_POLL_MS * 3;

export async function runBackupCycle(db: Db) {
  const started = Date.now();
  await recordJobStart(db, job, {
    expectedIntervalSec: BACKUP_POLL_MS / 1000,
    maxRuntimeSec: BACKUP_TIMEOUT_MS / 1000,
  });
  const result = await runFullBackupTask(db);
  await recordJobFinish(db, job, result.status === 'ok', Date.now() - started, result.message);
  return result;
}

// 独立时钟与防重入状态，不占用常规巡检的运行锁。跨进程互斥由快照脚本的文件锁保证。
export function startBackupScheduler(
  getDb: () => Db,
  delay = 0,
  interval = BACKUP_POLL_MS,
  execute = runBackupCycle,
) {
  let active: Promise<unknown> | undefined;
  let stopped = false;
  const tick = () => {
    if (stopped || active) return;
    active = Promise.resolve()
      .then(() => execute(getDb()))
      .catch((error) => {
        logger.error('backup_cycle_failed', { error: String(error) });
      })
      .finally(() => {
        active = undefined;
      });
  };
  const first = setTimeout(tick, delay);
  const timer = setInterval(tick, interval);
  first.unref();
  timer.unref();
  return async () => {
    stopped = true;
    clearTimeout(first);
    clearInterval(timer);
    await active;
  };
}

export function backupHealth(db: Db, now = new Date()) {
  const config = fullBackupSettings(db);
  if (!config.enabled) return { failed: false, timeout: false, overdue: false };
  const row = db.select().from(obsJobHeartbeats).where(eq(obsJobHeartbeats.job_key, job)).get();
  const enabledAt =
    db
      .select({ at: settings.updated_at })
      .from(settings)
      .where(eq(settings.key, SETTINGS_KEYS.FULL_BACKUP_ENABLED))
      .get()
      ?.at.getTime() ?? now.getTime();
  const running = row?.last_status === 'running';
  const elapsed = now.getTime() - (row?.last_started_at?.getTime() ?? enabledAt);
  const timeout = running
    ? elapsed > BACKUP_TIMEOUT_MS
    : row?.last_error === BACKUP_TIMEOUT_MESSAGE;
  let latest: number | undefined;
  try {
    const verified = verifiedBackups()[0];
    if (verified) latest = Date.parse(verified.verifiedAt);
  } catch {
    return { failed: true, timeout, overdue: false };
  }
  const due =
    latest === undefined ? enabledAt : Math.max(enabledAt, latest + config.intervalHours * 3600000);
  return {
    failed: (row?.failure_streak ?? 0) > 0,
    timeout,
    overdue: !running && (elapsed > grace || now.getTime() > due + grace),
  };
}
