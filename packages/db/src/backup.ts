import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { renameSync, rmSync } from 'node:fs';
import { mergeAnalytics } from './analytics.mjs';
import { createPool } from './client';

/**
 * 在线快照控制库(SQLite)到目标文件。
 *
 * 使用 better-sqlite3 的 .backup()(SQLite 在线备份 API):WAL 模式下无需停止写者
 * 即可得到一致快照,是 D5「不依赖外部 sqlite3 CLI」的备份原语。
 */
export async function snapshotDbTo(targetPath: string, sourcePath?: string): Promise<string> {
  const db = createPool(sourcePath);
  const stage = targetPath + '.' + randomUUID() + '.tmp';
  try {
    const split = (db.pragma('database_list') as { name: string }[]).some(
      (row) => row.name === 'analytics',
    );
    if (split) {
      db.exec('BEGIN');
      db.prepare('SELECT 1 FROM main.cncopy_storage JOIN analytics.cncopy_storage USING(id)').get();
      // better-sqlite3 supports attached databases ahead of the current @types release.
      const options: Database.BackupOptions & { attached: string } = {
        attached: 'analytics',
        progress: () => 1024,
      };
      await db.backup(stage + '.analytics', options);
    }
    await db.backup(stage);
    if (split) db.exec('COMMIT');
    const snapshot = new Database(stage);
    try {
      if (split) mergeAnalytics(snapshot, stage + '.analytics');
    } finally {
      snapshot.close();
    }
    renameSync(stage, targetPath);
  } finally {
    db.close();
    for (const suffix of ['', '.analytics']) {
      for (const sidecar of ['', '-shm', '-wal', '-journal']) {
        rmSync(stage + suffix + sidecar, { force: true });
      }
    }
  }
  return targetPath;
}
