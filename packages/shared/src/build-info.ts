import { readFileSync } from 'node:fs';
import path from 'node:path';
import { version as target } from '../../../package.json';

export interface BuildInfo {
  version: string;
  commit: string;
}

// A web update can move current before the old processes have exited. Read
// the directory pinned by the launcher, falling back to current for old images.
export function getBuildInfo(runtimeDir = process.env.APP_RUNTIME_DIR): BuildInfo {
  const release =
    process.env.CNCOPY_RELEASE_DIR || (runtimeDir && path.join(runtimeDir, 'current'));
  if (release) {
    try {
      const meta = JSON.parse(readFileSync(path.join(release, 'meta.json'), 'utf8'));
      if (typeof meta.version === 'string' && meta.version) {
        return { version: meta.version.replace(/^v/, ''), commit: meta.commit || 'unknown' };
      }
    } catch {
      // A standalone installation may have no runtime snapshot.
    }
  }
  return {
    version: (
      process.env.APP_VERSION?.trim() ||
      process.env.CNCOPY_BUILD_VERSION ||
      target
    ).replace(/^v/, ''),
    commit:
      process.env.APP_COMMIT?.trim() ||
      process.env.CNCOPY_BUILD_COMMIT ||
      process.env.GIT_COMMIT ||
      'dev',
  };
}
