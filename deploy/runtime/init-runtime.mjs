// Admin is the sole writer. Keep the image identity separate from the version
// selected by the web updater, so ordinary restarts also preserve rollbacks.
import { randomUUID } from 'node:crypto';
import {
  accessSync, constants, cpSync, existsSync, mkdirSync, readFileSync, readlinkSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = process.env.APP_RUNTIME_DIR;
const version = process.env.APP_VERSION || '';
const commit = process.env.APP_COMMIT || 'dev';
const image = process.env.CNCOPY_IMAGE_ID || version + ':' + commit;
const bootstrap = fileURLToPath(new URL('./bootstrap/', import.meta.url));
const current = path.join(root, 'current');
const marker = path.join(root, 'image-id');
const statePath = path.join(root, 'update-state.json');

function complete(dir) {
  return ['admin/apps/admin/server.js', 'admin/apps/admin/run-migrate.mjs',
    'web/apps/web/server.js', 'gateway/gateway', 'meta.json']
    .every((entry) => existsSync(path.join(dir, entry)));
}

function replace(name, create) {
  const tmp = name + '.' + randomUUID();
  create(tmp);
  renameSync(tmp, name);
}

function initialize() {
  if (!/^[0-9]+\.[0-9]+\.[0-9]+[-+.a-zA-Z0-9]*$/.test(version)) throw new Error('Invalid APP_VERSION');
  if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === image && complete(current)) return;

  const releases = path.join(root, 'releases');
  mkdirSync(releases, { recursive: true });
  mkdirSync(path.join(root, 'tmp'), { recursive: true });
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
  const previous = complete(current) ? readlinkSync(current) : null;
  const previousVersion = previous ? JSON.parse(readFileSync(path.join(current, 'meta.json'), 'utf8')).version : undefined;
  const stage = path.join(root, 'tmp', 'bootstrap-' + randomUUID());
  const base = 'v' + version;
  const name = existsSync(path.join(releases, base)) ? base + '-' + randomUUID().slice(0, 8) : base;
  try {
    cpSync(bootstrap, stage, { recursive: true, verbatimSymlinks: true });
    writeFileSync(path.join(stage, 'meta.json'), JSON.stringify({ version, commit, builtAt: new Date().toISOString() }));
    if (!complete(stage)) throw new Error('Incomplete image bootstrap');
    accessSync(path.join(stage, 'gateway/gateway'), constants.X_OK);
    renameSync(stage, path.join(releases, name));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }

  if (previous) replace(path.join(root, 'previous'), (tmp) => symlinkSync(previous, tmp));
  replace(current, (tmp) => symlinkSync('releases/' + name, tmp));
  replace(statePath, (tmp) => writeFileSync(tmp, JSON.stringify({
    schemaVersion: 1, currentVersion: version, previousVersion, crashCount: 0,
    generation: (state.generation ?? 0) + (existsSync(marker) || previous ? 1 : 0),
  }) + '\n'));
  replace(marker, (tmp) => writeFileSync(tmp, image + '\n'));
}

initialize();
