import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function validateTarEntries(listOut: string, verboseOut: string, resolvedDest: string): void {
  for (const rawLine of listOut.split('\n')) {
    const entry = rawLine.trim();
    if (!entry) continue;
    if (entry.startsWith('/') || entry.startsWith('\\')) {
      throw new Error(`Archive contains absolute path: ${entry}`);
    }
    const normalized = path.posix.normalize(entry.replace(/\\/g, '/'));
    if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
      throw new Error(`Archive contains path traversal: ${entry}`);
    }
    const targetPath = path.resolve(resolvedDest, normalized);
    if (targetPath !== resolvedDest && !targetPath.startsWith(resolvedDest + path.sep)) {
      throw new Error(`Archive entry escapes destination: ${entry}`);
    }
  }

  // 检查符号链接、硬链接与特殊设备文件
  for (const line of verboseOut.split('\n')) {
    if (!line.trim()) continue;
    const typeChar = line[0];
    if (typeChar === 'b' || typeChar === 'c' || typeChar === 'p') {
      throw new Error(`Archive contains forbidden special file: ${line}`);
    }
    if (typeChar === 'l' || typeChar === 'h') {
      const sep = typeChar === 'l' ? ' -> ' : line.includes(' link to ') ? ' link to ' : ' -> ';
      const sepIdx = line.indexOf(sep);
      if (sepIdx === -1) {
        throw new Error(`Archive contains unparseable link entry: ${line}`);
      }
      const linkTarget = line.slice(sepIdx + sep.length).trim();
      if (!linkTarget || linkTarget.startsWith('/') || linkTarget.startsWith('\\')) {
        throw new Error(`Archive contains forbidden link target: ${linkTarget}`);
      }
      let resolvedTarget: string;
      if (typeChar === 'h') {
        const normalizedTarget = path.posix.normalize(linkTarget.replace(/\\/g, '/'));
        if (
          normalizedTarget === '..' ||
          normalizedTarget.startsWith('../') ||
          normalizedTarget.includes('/../')
        ) {
          throw new Error(`Archive hardlink escapes destination: ${linkTarget}`);
        }
        resolvedTarget = path.resolve(resolvedDest, normalizedTarget);
      } else {
        const beforeSep = line.slice(0, sepIdx).trim();
        const entryPath = beforeSep.split(/\s+/).pop() ?? '';
        const linkDir = path.dirname(path.resolve(resolvedDest, entryPath));
        resolvedTarget = path.resolve(linkDir, linkTarget);
      }
      if (
        resolvedTarget !== resolvedDest &&
        !resolvedTarget.startsWith(resolvedDest + path.sep)
      ) {
        throw new Error(`Archive link escapes destination: ${line}`);
      }
    }
  }
}

/**
 * 异步安全解压 tar.gz（不阻塞 Node 事件循环）。
 */
export async function safeExtractTarGzAsync(tarGzPath: string, destDir: string): Promise<void> {
  const resolvedDest = path.resolve(destDir);
  const [{ stdout: listOut }, { stdout: verboseOut }] = await Promise.all([
    execFileAsync('tar', ['-tzf', tarGzPath], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    }),
    execFileAsync('tar', ['-tvzf', tarGzPath], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    }),
  ]);
  validateTarEntries(listOut, verboseOut, resolvedDest);
  await mkdir(resolvedDest, { recursive: true });
  await execFileAsync(
    'tar',
    ['-xzf', tarGzPath, '--no-same-owner', '--no-same-permissions', '-C', resolvedDest],
    { maxBuffer: 16 * 1024 * 1024 },
  );
}

/**
 * 同步安全解压 tar.gz（保留兼容导出）。
 */
export function safeExtractTarGz(tarGzPath: string, destDir: string): void {
  const resolvedDest = path.resolve(destDir);
  const listOut = execFileSync('tar', ['-tzf', tarGzPath], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const verboseOut = execFileSync('tar', ['-tvzf', tarGzPath], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  validateTarEntries(listOut, verboseOut, resolvedDest);
  mkdirSync(resolvedDest, { recursive: true });
  execFileSync('tar', ['-xzf', tarGzPath, '--no-same-owner', '--no-same-permissions', '-C', resolvedDest], {
    stdio: 'pipe',
    maxBuffer: 16 * 1024 * 1024,
  });
}
