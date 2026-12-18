import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { createRequire } from 'node:module';
import { buildInfo } from './version.mjs';

// Pass the identity before Turbo calculates its cache key, including tag-only changes.
const { version, commit } = buildInfo();
const require = createRequire(import.meta.url);
execFileSync(
  process.execPath,
  [require.resolve('turbo/bin/turbo'), 'build', ...process.argv.slice(2)],
  {
    env: { ...process.env, APP_VERSION: version, APP_COMMIT: commit },
    stdio: 'inherit',
  },
);
