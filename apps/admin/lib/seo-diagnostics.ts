import { type SiteContent } from '@cncopy/site-bundle';
const paths = [
  '/',
  '/about',
  '/account',
  '/contact',
  '/download',
  '/faq',
  '/guides',
  '/install',
  '/privacy',
  '/releases',
  '/search',
];
export function diagnostics(
  domain: string,
  seo: Record<string, unknown>,
  content: SiteContent,
  tags: Set<string>,
  platforms?: Set<string>,
) {
  const issues = new Set<string>();
  if (/请填写|请替换|待补充|示例内容|\bTODO\b|lorem ipsum/i.test(JSON.stringify(content)))
    issues.add('中文内容仍有占位符');
  if (platforms) {
    const text = [
      content.install.intro,
      ...content.install.steps.map((s) => s.title + ' ' + s.body),
      ...content.articles.map((a) => a.title),
    ]
      .join(' ')
      .toLowerCase();
    for (const platform of ['windows', 'macos', 'linux', 'android'])
      if (text.includes(platform) && !platforms.has(platform))
        issues.add('安装说明涉及 ' + platform + '，但首选版本缺少对应安装包');
  }
  const titles = new Map<string, string>();
  function title(value: unknown, path: string) {
    const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!key) issues.add(path + ' 缺少标题');
    else if (titles.has(key)) issues.add(path + ' 与 ' + titles.get(key) + ' 标题重复');
    else titles.set(key, path);
  }
  title(seo.title, '首页 SEO');
  if (typeof seo.description !== 'string' || !seo.description.trim())
    issues.add('首页 SEO 缺少摘要');
  if (!content.home.heroTitle.trim()) issues.add('首页缺少主标题');
  if (!content.install.steps.some((s) => s.body.trim())) issues.add('缺少安装步骤');
  if (!content.download.intro.trim()) issues.add('缺少下载说明');
  if (!content.faq.some((f) => f.q.trim() && f.a.trim())) issues.add('缺少常见问题');
  if (!content.articles.length) issues.add('尚无教程');
  const routes = new Set([...paths, ...content.articles.map((a) => '/guides/' + a.slug)]);
  function links(text: string, from: string) {
    for (const match of text
      .replace(/```[\s\S]*?```/g, '')
      .matchAll(/(?<!!)\[[^\]]*\]\(<?([^\s)>]+)/g)) {
      const target = match[1]!;
      if (target.startsWith('#')) continue;
      try {
        const url = new URL(target, 'https://' + domain + from);
        if (url.hostname !== domain || !/^https?:$/.test(url.protocol)) continue;
        const path = decodeURIComponent(url.pathname).replace(/\/+$/, '') || '/';
        if (
          routes.has(path) &&
          !(
            path === '/download' &&
            url.searchParams.has('tag') &&
            !tags.has(url.searchParams.get('tag')!)
          )
        )
          continue;
        if (path.startsWith('/releases/') && tags.has(path.slice(10))) continue;
        if (
          /^\/(api|go|images|_next)\//.test(path) ||
          (/\.[a-z]{2,5}$/i.test(path) && !path.startsWith('/releases/'))
        )
          continue;
      } catch {
        /* URL 格式有误 */
      }
      issues.add(from + ' 内链失效 ' + target.slice(0, 150));
    }
  }
  for (const a of content.articles) {
    const path = '/guides/' + a.slug;
    title(a.title, path);
    if (!a.description.trim()) issues.add(path + ' 缺少摘要');
    if (!a.body.trim()) issues.add(path + ' 缺少正文');
    links(a.body, path);
  }
  links(content.about.body, '/about');
  links(content.privacy.body, '/privacy');
  for (const item of content.faq) links(item.a, '/faq');
  for (const step of content.install.steps) links(step.body, '/install');
  for (const row of content.releaseSummaries)
    if (tags.has(row.tag)) links(row.summary, '/releases/' + encodeURIComponent(row.tag));
  return [...issues];
}
