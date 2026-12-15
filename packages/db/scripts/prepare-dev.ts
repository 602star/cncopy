import { existsSync } from 'node:fs';
import { resolveDbFile } from '../src/client';
import { runMigrations } from '../src/migrate';

// 先于 Web、Admin 和网关执行。已有文件也可能来自旧版，不能据此跳过迁移。
const file = resolveDbFile();
const firstRun = file !== ':memory:' && !existsSync(file);
runMigrations(file);
console.log('[INIT] SQLite migrations up to date.');

// 只有一键启动首次创建数据库时才初始化演示数据。普通 pnpm dev 不写入演示数据。
if (firstRun && process.argv.includes('--seed-if-new')) {
  await import('./seed');
}
