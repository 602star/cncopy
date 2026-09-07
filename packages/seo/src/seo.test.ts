import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLlmsTxt, buildRobotsTxt, buildSitemapXml, escapeXml } from './seo';

test('robots.txt disallows sensitive paths', () => {
  const txt = buildRobotsTxt({ allowGptBot: true, allowOaiSearchBot: true, sitemapUrl: 'https://a.cn/sitemap.xml' });
  assert.match(txt, /User-agent: \*/);
  assert.match(txt, /Disallow: \/go\//);
  assert.match(txt, /Disallow: \/api\//);
  assert.match(txt, /Disallow: \/d\//);
  assert.match(txt, /Disallow: \/admin/);
  assert.match(txt, /Disallow: \/redeem/);
  assert.match(txt, /Sitemap: https:\/\/a\.cn\/sitemap\.xml/);
});

test('robots.txt blocks AI bots when disallowed', () => {
  const txt = buildRobotsTxt({ allowGptBot: false, allowOaiSearchBot: false, sitemapUrl: 'https://a.cn/sitemap.xml' });
  assert.match(txt, /User-agent: GPTBot\nDisallow: \//);
  assert.match(txt, /User-agent: OAI-SearchBot\nDisallow: \//);
});

test('robots.txt allows AI bots by default', () => {
  const txt = buildRobotsTxt({ allowGptBot: true, allowOaiSearchBot: true, sitemapUrl: 'https://a.cn/sitemap.xml' });
  assert.doesNotMatch(txt, /User-agent: GPTBot/);
});

test('sitemap XML escapes and formats entries', () => {
  const xml = buildSitemapXml([
    { loc: 'https://a.cn/', lastmod: '2026-08-16' },
    { loc: 'https://a.cn/download?a=1&b=2' },
  ]);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /<loc>https:\/\/a\.cn\/<\/loc>/);
  assert.match(xml, /<lastmod>2026-08-16<\/lastmod>/);
  assert.match(xml, /<loc>https:\/\/a\.cn\/download\?a=1&amp;b=2<\/loc>/);
});

test('escapeXml escapes special chars', () => {
  assert.equal(escapeXml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
});

test('llms.txt lists main pages', () => {
  const txt = buildLlmsTxt({ siteName: 'Demo 中文站', description: '官方下载', baseUrl: 'https://a.cn/' });
  assert.match(txt, /# Demo 中文站/);
  assert.match(txt, /- \[下载\]\(https:\/\/a\.cn\/download\)/);
  assert.match(txt, /- \[更新日志\]\(https:\/\/a\.cn\/releases\)/);
});

test('llms.txt without releases does not include version list', () => {
  const txt = buildLlmsTxt({ siteName: 'Demo', description: 'x', baseUrl: 'https://a.cn' });
  assert.doesNotMatch(txt, /## 版本列表/);
});

test('llms.txt with releases includes version list', () => {
  const txt = buildLlmsTxt({
    siteName: 'Demo',
    description: 'x',
    baseUrl: 'https://a.cn',
    releases: [
      { tag: 'v2.0.0', name: 'Major Update', publishedAt: '2026-08-01T00:00:00Z' },
      { tag: 'v1.5.0', name: null, publishedAt: null },
    ],
  });
  assert.match(txt, /## 版本列表/);
  assert.match(txt, /- \[v2\.0\.0 — Major Update\]\(https:\/\/a\.cn\/releases\/v2\.0\.0\) \(2026-08-01\)/);
  assert.match(txt, /- \[v1\.5\.0\]\(https:\/\/a\.cn\/releases\/v1\.5\.0\)/);
});

test('llms.txt with empty releases array does not include version list', () => {
  const txt = buildLlmsTxt({ siteName: 'Demo', description: 'x', baseUrl: 'https://a.cn', releases: [] });
  assert.doesNotMatch(txt, /## 版本列表/);
});

test('llms.txt lists guides link in main pages', () => {
  const txt = buildLlmsTxt({ siteName: 'Demo', description: 'x', baseUrl: 'https://a.cn' });
  assert.match(txt, /- \[使用教程\]\(https:\/\/a\.cn\/guides\)/);
});

test('llms.txt includes articles and install steps when provided', () => {
  const txt = buildLlmsTxt({
    siteName: 'Demo',
    description: 'x',
    baseUrl: 'https://a.cn',
    installSteps: [{ title: '部署', body: 'docker compose up' }],
    articles: [{ slug: 'install-guide', title: '安装教程', description: '分步安装' }],
  });
  assert.match(txt, /## 安装步骤/);
  assert.match(txt, /1\. \*\*部署\*\*：docker compose up/);
  assert.match(txt, /## 使用教程/);
  assert.match(txt, /- \[安装教程\]\(https:\/\/a\.cn\/guides\/install-guide\) — 分步安装/);
});

test('llms.txt without articles or steps omits those sections', () => {
  const txt = buildLlmsTxt({ siteName: 'Demo', description: 'x', baseUrl: 'https://a.cn' });
  assert.doesNotMatch(txt, /## 使用教程/);
  assert.doesNotMatch(txt, /## 安装步骤/);
});
