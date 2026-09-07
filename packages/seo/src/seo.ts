/**
 * SEO / AI Search 纯生成逻辑(依据 V1_IMPLEMENTATION_PLAN.md §23)。
 *
 * - robots.txt:敏感路径一律 disallow,按站点配置开关 GPTBot / OAI-SearchBot;
 * - sitemap.xml:只接受调用方传入的 canonical / public / indexable URL;
 * - llms.txt:站点级 AI 搜索引擎辅助说明(不作为排名依赖)。
 */

export interface RobotsOptions {
  /** 站点级 seo_json 配置(缺省默认允许)。 */
  allowGptBot: boolean;
  allowOaiSearchBot: boolean;
  /** 绝对 sitemap URL。 */
  sitemapUrl: string;
}

const SENSITIVE_DISALLOW = ['/go/', '/api/', '/d/', '/admin/', '/redeem'];

export function buildRobotsTxt(opts: RobotsOptions): string {
  const lines: string[] = ['User-agent: *'];
  for (const path of SENSITIVE_DISALLOW) lines.push(`Disallow: ${path}`);
  lines.push('');

  if (!opts.allowGptBot) {
    lines.push('User-agent: GPTBot', 'Disallow: /', '');
  }
  if (!opts.allowOaiSearchBot) {
    lines.push('User-agent: OAI-SearchBot', 'Disallow: /', '');
  }

  lines.push(`Sitemap: ${opts.sitemapUrl}`);
  return lines.join('\n');
}

const XML_ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => XML_ESCAPE[c] ?? c);
}

export interface SitemapEntry {
  /** 绝对 URL。 */
  loc: string;
  /** YYYY-MM-DD,可选。 */
  lastmod?: string;
}

export function buildSitemapXml(entries: SitemapEntry[]): string {
  const urls = entries
    .map((e) => {
      const lastmod = e.lastmod ? `\n    <lastmod>${escapeXml(e.lastmod)}</lastmod>` : '';
      return `  <url>\n    <loc>${escapeXml(e.loc)}</loc>${lastmod}\n  </url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export interface LlmsTxtOptions {
  siteName: string;
  description: string;
  baseUrl: string;
  /**
   * 可选：版本列表，按发布时间倒序。
   * 传入后会在「主要页面」后追加「版本列表」小节。
   */
  releases?: { tag: string; name: string | null; publishedAt: string | null }[];
  /** 可选：长尾教程文章（覆盖搜索意图），追加「使用教程」小节。 */
  articles?: { slug: string; title: string; description: string }[];
  /** 可选：安装步骤，追加「安装步骤」小节。 */
  installSteps?: { title: string; body: string }[];
}

export function buildLlmsTxt(opts: LlmsTxtOptions): string {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const lines = [
    `# ${opts.siteName}`,
    '',
    `> ${opts.description}`,
    '',
    '## 主要页面',
    '',
    `- [首页](${base}/)`,
    `- [下载](${base}/download)`,
    `- [更新日志](${base}/releases)`,
    `- [安装](${base}/install)`,
    `- [使用教程](${base}/guides)`,
    `- [常见问题](${base}/faq)`,
    '',
  ];

  // 安装步骤（供 AI 理解安装流程）
  if (opts.installSteps && opts.installSteps.length > 0) {
    lines.push('## 安装步骤', '');
    opts.installSteps.forEach((s, i) => {
      lines.push(`${i + 1}. **${s.title}**：${s.body}`);
    });
    lines.push('');
  }

  // 使用教程（长尾文章，覆盖搜索意图）
  if (opts.articles && opts.articles.length > 0) {
    lines.push('## 使用教程', '');
    for (const a of opts.articles) {
      lines.push(`- [${a.title}](${base}/guides/${encodeURIComponent(a.slug)}) — ${a.description}`);
    }
    lines.push('');
  }

  // 版本列表（按 Release 展开）
  if (opts.releases && opts.releases.length > 0) {
    lines.push('## 版本列表', '');
    for (const r of opts.releases) {
      const label = r.name ? `${r.tag} — ${r.name}` : r.tag;
      const date = r.publishedAt ? ` (${r.publishedAt.slice(0, 10)})` : '';
      lines.push(`- [${label}](${base}/releases/${encodeURIComponent(r.tag)})${date}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}