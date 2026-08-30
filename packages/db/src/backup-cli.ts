import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { snapshotDbTo } from './backup';

// CLI 入口:tsx src/backup-cli.ts <targetPath>
// 独立于 backup.ts,避免把 process.argv / node:fs 等 Node-only 代码经
// @cncopy/db 桶导出泄漏进 Next.js(web/admin)的构建图。
const target = process.argv[2];
if (!target) {
  console.error('usage: tsx src/backup-cli.ts <targetPath>');
  process.exit(2);
}

const abs = path.resolve(target);
mkdirSync(path.dirname(abs), { recursive: true });
snapshotDbTo(abs)
  .then((p) => console.log(`backup written: ${p}`))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
