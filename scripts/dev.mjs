// Shared by pnpm dev and the macOS, Linux and Windows launchers.
import console from 'node:console';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import process from 'node:process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { buildInfo } from './version.mjs';

if (existsSync('.env')) process.loadEnvFile('.env');
const { version, commit } = buildInfo();
const env = { ...process.env, APP_VERSION: version, APP_COMMIT: commit };
console.log('CnCopy', version, commit);

const children = new Set();
function stop(code) {
  process.exitCode ??= code;
  for (const child of children) child.kill('SIGTERM');
}
function start(command, args, childEnv) {
  const child = spawn(command, args, { stdio: 'inherit', env: childEnv });
  children.add(child);
  child.once('error', (error) => {
    console.error(error.message);
    stop(1);
  });
  child.once('exit', (code) => {
    children.delete(child);
    stop(code ?? 1);
  });
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));

if (!process.argv.includes('--core')) {
  if (!env.TICKET_SIGNING_SECRET || spawnSync('go', ['version']).status !== 0) {
    console.warn('未启动下载网关，请配置 TICKET_SIGNING_SECRET 并安装 Go 1.26.x。');
  } else {
    const cwd = 'apps/download-gateway';
    const binary = process.platform === 'win32' ? 'bin/gateway.exe' : 'bin/gateway';
    mkdirSync(path.join(cwd, 'bin'), { recursive: true });
    const build = spawnSync('go', ['build', '-trimpath', '-o', binary, './cmd/gateway'], {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, CGO_ENABLED: '0' },
    });
    if (build.status !== 0) process.exit(build.status ?? 1);
    const cache =
      env.CACHE_ROOT && env.CACHE_ROOT !== '/var/cache/release-gateway'
        ? env.CACHE_ROOT
        : path.resolve('cache');
    mkdirSync(cache, { recursive: true });
    start(path.join(cwd, binary), [], {
      ...env,
      ADMIN_PASSWORD: '',
      ADMIN_USERNAME: '',
      SESSION_SECRET: '',
      CARD_SIGNING_SECRET: '',
      CARD_DERIVATION_SECRET: '',
      REDEEM_CODE_PEPPER: '',
      GATEWAY_DATABASE_URL: env.DATABASE_URL || 'file:./data/cncopy.db',
      CACHE_ROOT: cache,
      CACHE_META_DB:
        env.CACHE_META_DB && env.CACHE_META_DB !== '/var/cache/release-gateway/cache.db'
          ? env.CACHE_META_DB
          : path.join(cache, 'cache.db'),
      GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS: env.GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS || 'true',
    });
  }
}
const require = createRequire(import.meta.url);
start(process.execPath, [require.resolve('turbo/bin/turbo'), 'dev'], env);
