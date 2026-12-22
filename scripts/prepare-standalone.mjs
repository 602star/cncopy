import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const app = process.argv[2];
if (!['web', 'admin'].includes(app)) throw new Error('Usage: node scripts/prepare-standalone.mjs web|admin');
const appDir = path.join(root, 'apps', app);
const output = path.join(appDir, '.next', 'standalone');
const targetApp = path.join(output, 'apps', app);
if (!existsSync(path.join(targetApp, 'server.js'))) {
  throw new Error(`Missing apps/${app}/server.js; build with outputFileTracingRoot set to the repository root.`);
}

// Next does not copy public/static assets. Keep local smoke tests and Docker identical.
const copies = [
  [path.join(appDir, 'public'), path.join(targetApp, 'public')],
  [path.join(appDir, '.next', 'static'), path.join(targetApp, '.next', 'static')],
  [path.join(root, 'content'), path.join(output, 'content')],
  [path.join(root, 'pnpm-workspace.yaml'), path.join(output, 'pnpm-workspace.yaml')],
];
if (app === 'admin') {
  copies.push(
    [path.join(root, 'deploy', 'scripts', 'snapshot.py'), path.join(output, 'deploy', 'scripts', 'snapshot.py')],
    [path.join(root, 'deploy', 'scripts', 'sqlite-monitor.py'), path.join(output, 'deploy', 'scripts', 'sqlite-monitor.py')],
    [path.join(root, 'packages/db/src/analytics.mjs'), path.join(output, 'packages/db/src/analytics.mjs')],
    [path.join(root, 'packages', 'db', 'migrations'), path.join(output, 'packages', 'db', 'migrations')],
    [path.join(root, 'scripts', 'run-migrate.mjs'), path.join(targetApp, 'run-migrate.mjs')],
  );
}
// Never ship local runtime data/backups in standalone output or release tarballs.
for (const dir of ['data', 'backups', '.e2e-data', 'database', 'uploads', 'runtime', 'logs', 'secrets', 'cache']) {
  rmSync(path.join(output, dir), { recursive: true, force: true });
}
for (const [source, destination] of copies) {
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true, dereference: true });
}

// These assets are loaded dynamically, so a successful build alone is insufficient.
const pnpmDir = path.join(output, 'node_modules', '.pnpm');
const dependencies = readdirSync(pnpmDir);
function requireAsset(prefix, suffix) {
  const found = dependencies.some((entry) => entry.startsWith(prefix) && existsSync(path.join(pnpmDir, entry, suffix)));
  if (!found) throw new Error(`Standalone ${app} is missing runtime asset: ${prefix}/${suffix}`);
}
requireAsset('better-sqlite3@', 'node_modules/better-sqlite3/build/Release/better_sqlite3.node');
requireAsset('nodemailer@', 'node_modules/nodemailer/dist/cjs/nodemailer.js');
if (app === 'admin') {
  requireAsset('drizzle-orm@', 'node_modules/drizzle-orm/better-sqlite3/migrator.js');
}
console.log(`Standalone ${app}: server, static assets, content and runtime dependencies prepared.`);
