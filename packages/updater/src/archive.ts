import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * 安全解压 tar.gz：
 * 1. 先用 `tar -tzf` 与 `tar -tvzf` 预检全部条目；
 * 2. 拒绝绝对路径、`..` 路径穿越、设备节点、FIFO 以及指向解压目录外部的符号链接；
 * 3. 通过校验后再解压到目标目录。
 */
export function safeExtractTarGz(tarGzPath: string, destDir: string): void {
  const listOut = execFileSync('tar', ['-tzf', tarGzPath], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });

  const resolvedDest = path.resolve(destDir);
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
  const verboseOut = execFileSync('tar', ['-tvzf', tarGzPath], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  for (const line of verboseOut.split('\n')) {
    if (!line.trim()) continue;
    const typeChar = line[0];
    if (typeChar === 'b' || typeChar === 'c' || typeChar === 'p') {
      throw new Error(`Archive contains forbidden special file: ${line}`);
    }
    if (typeChar === 'l' || typeChar === 'h') {
      const arrowIdx = line.indexOf(' -> ');
      if (arrowIdx !== -1) {
        const linkTarget = line.slice(arrowIdx + 4).trim();
        if (linkTarget.startsWith('/')) {
          throw new Error(`Archive contains absolute symlink target: ${linkTarget}`);
        }
        const beforeArrow = line.slice(0, arrowIdx).trim().split(/\s+/).pop() ?? '';
        const linkDir = path.dirname(path.resolve(resolvedDest, beforeArrow));
        const resolvedTarget = path.resolve(linkDir, linkTarget);
        if (
          resolvedTarget !== resolvedDest &&
          !resolvedTarget.startsWith(resolvedDest + path.sep)
        ) {
          throw new Error(`Archive symlink escapes destination: ${beforeArrow} -> ${linkTarget}`);
        }
      }
    }
  }

  mkdirSync(resolvedDest, { recursive: true });
  execFileSync('tar', ['-xzf', tarGzPath, '-C', resolvedDest], {
    stdio: 'pipe',
    maxBuffer: 16 * 1024 * 1024,
  });
}
