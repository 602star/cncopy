import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sanitizeSlug } from '@cncopy/shared';
import { emptyContent, parseSiteContent, serializeSiteContent, type SiteContent } from './content';

// 内容目录键纯逻辑上收到 @cncopy/shared,此处 re-export 保持既有公共 API 不变。
export { contentSlug, sanitizeSlug } from '@cncopy/shared';

/**
 * 内容文件 IO。内容统一放在仓库根 `content/sites/<slug>/site-content.json`。
 *
 * 与 apps/web、apps/admin 原 `resolveContentRoot` 候选逻辑一致:
 *  - turbo/next 在各自 package 目录(如 apps/web / packages/site-bundle)运行时,
 *    通过 `../../content/sites` 回到仓库根;
 *  - 从仓库根直接运行时命中 `content/sites`。
 */

function resolveContentRoot(): string {
  const candidates = [
    path.join(process.cwd(), '..', '..', 'content', 'sites'),
    path.join(process.cwd(), 'content', 'sites'),
    path.join(process.cwd(), '..', 'content', 'sites'),
  ];
  for (const c of candidates) {
    // Runtime mount discovery; content is explicitly copied by prepare-standalone.
    if (existsSync(/* turbopackIgnore: true */ c)) return c;
  }
  return path.join(process.cwd(), '..', '..', 'content', 'sites');
}

export function contentFilePath(slug: string): string {
  return path.join(resolveContentRoot(), sanitizeSlug(slug), 'site-content.json');
}

/** 读取某站点内容;文件缺失/损坏时返回空内容,保证站点仍可渲染。 */
export function readSiteContentFile(slug: string): SiteContent {
  const file = contentFilePath(slug);
  if (!existsSync(file)) return emptyContent;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return parseSiteContent(raw);
  } catch {
    return emptyContent;
  }
}

/** 写入某站点内容(确定性序列化),返回写入的绝对路径。 */
export function writeSiteContentFile(slug: string, content: SiteContent): string {
  const file = contentFilePath(slug);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, serializeSiteContent(content), 'utf-8');
  return file;
}

export { resolveContentRoot };
