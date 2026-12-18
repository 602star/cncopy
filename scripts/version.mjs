import console from 'node:console';
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;

function git(...args) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

// Only explicit release metadata overrides the workspace version. A test
// installation, the latest published tag and a live deployment are independent.
function parseVersion(raw) {
  const value = raw?.trim().replace(/^v/, '') || '';
  if (
    !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/.test(
      value,
    )
  ) {
    throw new Error('Invalid release version');
  }
  return value;
}

export function buildInfo() {
  const commit = process.env.APP_COMMIT?.trim() || git('rev-parse', 'HEAD');
  const version = parseVersion(process.env.APP_VERSION?.trim() || base);
  if (/\s/.test(commit)) throw new Error('Invalid APP_COMMIT');
  return { version, commit: commit || 'dev' };
}

function checkPackages(sync) {
  for (const dir of ['apps', 'packages', 'workers']) {
    for (const name of readdirSync(path.join(root, dir))) {
      const file = path.join(root, dir, name, 'package.json');
      if (!existsSync(file)) continue;
      const source = readFileSync(file, 'utf8');
      const pkg = JSON.parse(source);
      if (pkg.version === base) continue;
      if (!sync)
        throw new Error(pkg.name + ' version differs from ' + base + '. Run pnpm version:sync');
      writeFileSync(file, source.replace(/"version":\s*"[^"]+"/, '"version": "' + base + '"'));
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, raw] = process.argv.slice(2);
  const { version, commit } = buildInfo();
  if (action === '--release') {
    checkPackages(false);
    const release = parseVersion(raw);
    if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'v' + release) {
      throw new Error('Release must match the Git tag');
    }
    if (release !== base) {
      throw new Error(
        'Release must match package.json v' + base + '. Update the workspace before tagging.',
      );
    }
    console.log(release);
  } else if (action === '--docker') {
    // Source archives and direct docker builds have no .git. Identify the complete
    // build context so a rebuild can't silently reuse an older runtime snapshot.
    const id =
      'source-' +
      execFileSync(
        'sh',
        [
          '-eo',
          'pipefail',
          '-c',
          'find . -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum',
        ],
        { cwd: root, encoding: 'utf8' },
      ).slice(0, 16);
    writeFileSync('/build-version', version);
    writeFileSync('/build-commit', id);
  } else if (action === '--go') {
    console.log('-X main.version=' + version + ' -X main.commit=' + commit);
  } else {
    checkPackages(action === '--sync');
    console.log(JSON.stringify({ version, commit }));
  }
}
