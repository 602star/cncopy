/**
 * 站点内容目录键纯逻辑(内容目录 content/sites/<slug>)。
 *
 * 由 web site-resolver、admin 内容读写、site-bundle IO 三处共用同一套语义,
 * 避免 slug 回退/清洗规则在多处漂移。
 */

/** 防路径遍历:移除 `..` 与 `/`、`\` 字符。 */
export function sanitizeSlug(slug: string): string {
  return String(slug)
    .replace(/\.\./g, '')
    .replace(/[/\\]/g, '');
}

/** 内容目录键:优先 site.slug,回退 project.key。 */
export function contentSlug(siteSlug: string | null | undefined, projectKey: string): string {
  return siteSlug && siteSlug.length > 0 ? sanitizeSlug(siteSlug) : sanitizeSlug(projectKey);
}
