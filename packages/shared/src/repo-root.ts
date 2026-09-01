import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * 向上定位 monorepo 仓库根(pnpm-workspace.yaml 所在目录)。
 *
 * 单一实现,供 db(resolveDbFile / migrationsFolder)、config、admin 的 blob-store
 * 等所有需要「以仓库根为基准解析相对路径」的地方复用,避免各包各自硬编码扫描逻辑。
 */
export function findRepoRoot(start: string): string {
  let dir = path.resolve(start);
  for (let i = 0; i < 12; i++) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(start);
}
