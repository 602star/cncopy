import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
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
for (const [source, destination] of [
  [path.join(appDir, 'public'), path.join(targetApp, 'public')],
  [path.join(appDir, '.next', 'static'), path.join(targetApp, '.next', 'static')],
  [path.join(root, 'content'), path.join(output, 'content')],
  [path.join(root, 'pnpm-workspace.yaml'), path.join(output, 'pnpm-workspace.yaml')],
]) {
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
if (app === 'admin') {
  requireAsset('ip2region@', 'node_modules/ip2region/data/ip2region.db');
  requireAsset('ip2region@', 'node_modules/ip2region/data/ipv6wry.db');
  requireAsset('nodemailer@', 'node_modules/nodemailer/dist/cjs/nodemailer.js');
}
console.log(`Standalone ${app}: server, static assets, content and runtime dependencies prepared.`);
