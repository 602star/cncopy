import { createPool } from './client';

/**
 * 在线快照控制库(SQLite)到目标文件。
 *
 * 使用 better-sqlite3 的 .backup()(SQLite 在线备份 API):WAL 模式下无需停止写者
 * 即可得到一致快照,是 D5「不依赖外部 sqlite3 CLI」的备份原语。
 */
export async function snapshotDbTo(targetPath: string, sourcePath?: string): Promise<string> {
  const db = createPool(sourcePath);
  try {
    await db.backup(targetPath);
  } finally {
    db.close();
  }
  return targetPath;
}
