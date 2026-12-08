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
        // 硬链接目标在 tar 归档中始终相对于归档根目录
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
        // 符号链接目标相对于链接文件所在目录（允许目录内相对 ../ 跳转，但解析后不得逃逸出 resolvedDest）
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

  mkdirSync(resolvedDest, { recursive: true });
  execFileSync('tar', ['-xzf', tarGzPath, '--no-same-owner', '--no-same-permissions', '-C', resolvedDest], {
    stdio: 'pipe',
    maxBuffer: 16 * 1024 * 1024,
  });
}
