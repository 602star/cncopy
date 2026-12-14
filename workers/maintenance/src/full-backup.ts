import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { eq, resolveDbFile, settings, SETTINGS_KEYS, type Db } from '@cncopy/db';
import { createLogger, findRepoRoot } from '@cncopy/shared';
import type { MaintenanceResult } from './maintenance';

export const BACKUP_TIMEOUT_MS = 3_600_000;
export const BACKUP_TIMEOUT_MESSAGE = '完整备份超过 1 小时，已终止，请检查磁盘和恢复演练日志。';
const run = promisify(execFile);
const logger = createLogger('maintenance');
const files = ['cncopy.db', 'content-sites.tar.gz', 'uploads.tar', 'manifest.json'];

function fullBackupDir() {
  const custom = process.env.FULL_BACKUP_DIR?.trim();
  return custom
    ? path.resolve(findRepoRoot(process.cwd()), custom)
    : path.join(path.dirname(resolveDbFile()), 'full-backups');
}

export function fullBackupSettings(db: Db) {
  const read = (key: string) =>
    db.select({ value: settings.value }).from(settings).where(eq(settings.key, key)).get()?.value;
  const enabled = read(SETTINGS_KEYS.FULL_BACKUP_ENABLED) === 'true';
  const intervalHours = Number(read(SETTINGS_KEYS.FULL_BACKUP_INTERVAL_HOURS) ?? 24);
  return { enabled, intervalHours };
}

// 只展示经过隔离恢复的完整备份。巡检时检查文件存在和大小，避免每五分钟重算大文件摘要。
export function verifiedBackups() {
  const dir = fullBackupDir();
  const snapshots: { name: string; verifiedAt: string; size: number }[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return snapshots;
    throw error;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d{8}-\d{6}$/.test(entry.name)) continue;
    const folder = path.join(dir, entry.name);
    try {
      const proof = JSON.parse(readFileSync(path.join(folder, 'verified.json'), 'utf8'));
      if (
        !Number.isFinite(proof.time) ||
        !files.every((file) => statSync(path.join(folder, file)).size === proof.sizes[file])
      )
        continue;
      snapshots.push({
        name: entry.name,
        verifiedAt: new Date(proof.time * 1000).toISOString(),
        size: files.reduce((n, file) => n + Number(proof.sizes[file]), 0),
      });
    } catch {
      continue;
    }
  }
  return snapshots.sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt));
}

export async function runFullBackupTask(db: Db): Promise<MaintenanceResult> {
  const task = 'full-backup';
  try {
    const { enabled, intervalHours } = fullBackupSettings(db);
    if (!enabled) return { task, status: 'ok', message: 'disabled' };
    if (!Number.isSafeInteger(intervalHours) || intervalHours < 1)
      throw new Error('invalid full backup interval');
    const root = findRepoRoot(process.cwd());
    const before = verifiedBackups()[0];
    const age = before ? Date.now() - Date.parse(before.verifiedAt) : Infinity;
    if (age >= 0 && age < intervalHours * 3600000)
      return { task, status: 'ok', message: 'not due', count: 0 };
    const script = path.join(root, 'deploy', 'scripts', 'snapshot.py');
    // Python 在持有目录锁时再次检查到期时间，兼容独立和内嵌维护进程。
    await run('python3', ['-I', '-B', script, 'scheduled', String(intervalHours)], {
      cwd: root,
      timeout: BACKUP_TIMEOUT_MS,
      env: { ...process.env, DATABASE_URL: 'file:' + resolveDbFile(), BACKUP_DIR: fullBackupDir() },
    });
    const latest = verifiedBackups()[0];
    if (!latest || latest.name === before?.name) throw new Error('missing verified snapshot');
    logger.info('full_backup_verified', latest);
    return { task, status: 'ok', message: latest.name, count: 1 };
  } catch (error) {
    logger.error('full_backup_failed', { error: String(error) });
    return {
      task,
      status: 'error',
      message: (error as { killed?: boolean })?.killed
        ? BACKUP_TIMEOUT_MESSAGE
        : '完整备份或隔离恢复演练失败，请检查维护日志、磁盘空间和文件路径。',
    };
  }
}
