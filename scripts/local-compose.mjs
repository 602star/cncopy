import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseEnv } from 'node:util';
import { buildInfo } from './version.mjs';

// Production mode has no default admin password. Fill only missing local secrets,
// without modifying the developer's .env or sharing admin credentials with Web.
function localSecrets() {
  const env = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
  const file = '.env.docker.local';
  const keys = ['ADMIN_PASSWORD', 'SESSION_SECRET', 'TICKET_SIGNING_SECRET', 'REDEEM_CODE_PEPPER'];
  if (keys.every((key) => env[key])) return;
  if (!existsSync(file)) {
    const lines = keys.map((key) => key + '=' + randomBytes(32).toString('hex'));
    writeFileSync(file, lines.join('\n') + '\n', { mode: 0o600, flag: 'wx' });
  }
  const defaults = parseEnv(readFileSync(file, 'utf8'));
  const missing = keys.filter((key) => !env[key]);
  console.error('本地 Docker 从 ' + file + ' 补充 ' + missing.join(', '));
  const services = {};
  for (const [name, allowed] of Object.entries({
    admin: keys,
    web: ['TICKET_SIGNING_SECRET', 'REDEEM_CODE_PEPPER'],
    gateway: ['TICKET_SIGNING_SECRET'],
  })) {
    const environment = {};
    for (const key of missing) {
      if (!defaults[key]) throw new Error(file + ' 缺少 ' + key);
      if (allowed.includes(key)) environment[key] = defaults[key];
    }
    services[name] = { environment };
  }
  return JSON.stringify({ services });
}

const { version, commit } = buildInfo();
console.error('CnCopy', version, commit);
// Pre-create nested bind sources on the host. Docker Desktop can otherwise
// create the submount in its VM instead of the host's shared directory.
if (process.argv.includes('up')) {
  const data = process.env.CNCOPY_DATA_DIR || path.resolve('data');
  for (const dir of ['uploads', 'backups', 'audit-archive']) {
    mkdirSync(path.join(data, dir), { recursive: true });
  }
  mkdirSync(process.env.CNCOPY_CACHE_DIR || path.resolve('cache'), { recursive: true });
}
const input = process.argv[2] === 'up' ? localSecrets() : undefined;
const result = spawnSync(
  'docker',
  [
    'compose',
    '-f',
    'deploy/docker-compose/compose.yml',
    ...(input ? ['-f', '-'] : []),
    '--profile',
    'core',
    '--profile',
    'download',
    ...process.argv.slice(2),
  ],
  {
    input,
    stdio: [input ? 'pipe' : 'inherit', 'inherit', 'inherit'],
    env: {
      ...process.env,
      GHCR_OWNER: 'local',
      APP_VERSION: version,
      APP_COMMIT: commit,
      UPDATE_REQUIRE_GATEWAY: '1',
    },
  },
);
if (result.error) throw result.error;
process.exitCode = result.status;
