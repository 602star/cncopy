import { spawnSync } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const dbDir = fileURLToPath(new URL('../packages/db/', import.meta.url));

// Requiring the package alone does not load the native binding; open a database.
function probe() {
  return spawnSync(process.execPath, ['-e', `
    const Database = require('better-sqlite3');
    const db = new Database(':memory:');
    db.prepare('SELECT 1').get();
    db.close();
  `], { cwd: dbDir, encoding: 'utf8' });
}

const initial = probe();
if (initial.status !== 0) {
  console.warn(`[INIT] SQLite native module is unavailable for Node ${process.version}; rebuilding...`);
  // Recursive rebuild is required: better-sqlite3 belongs to a workspace package.
  const rebuilt = process.platform === 'win32'
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'pnpm -r rebuild better-sqlite3'], {
        cwd: repoRoot, stdio: 'inherit',
      })
    : spawnSync('pnpm', ['-r', 'rebuild', 'better-sqlite3'], { cwd: repoRoot, stdio: 'inherit' });
  const checked = rebuilt.status === 0 ? probe() : initial;
  if (rebuilt.status !== 0 || checked.status !== 0) {
    console.error(checked.error?.message || checked.stderr || 'SQLite native module check failed.');
    console.error('[ERROR] Run pnpm install and pnpm -r rebuild better-sqlite3, then retry.');
    process.exit(1);
  }
  console.log('[INIT] SQLite native module rebuilt and verified.');
}
