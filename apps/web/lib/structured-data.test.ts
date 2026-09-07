import { describe, expect, it } from 'vitest';
import type { ResolvedSite } from '@cncopy/site-config';
import { buildSiteJsonLd, buildArticleJsonLd } from './structured-data';

function makeSite(overrides: Partial<ResolvedSite> = {}): ResolvedSite {
  return {
    id: 1,
    projectId: 1,
    slug: 'demo',
    projectKey: 'demo',
    projectName: 'Demo',
    domain: 'demo.example.cn',
    downloadDomain: null,
    nameZh: null,
    brandName: 'Demo',
    locale: 'zh-CN',
    logoUrl: null,
    githubVisibility: 'PUBLIC',
    licenseName: 'MIT',
    officialUrl: 'https://demo.example.com',
    docsUrl: 'https://demo.example.com/docs',
    githubOwner: 'owner',
    githubRepo: 'repo',
    theme: {},
    seo: {},
    analytics: {},
    ...overrides,
  };
}

function graphOf(ld: Record<string, unknown>): Array<Record<string, unknown>> {
  return ld['@graph'] as Array<Record<string, unknown>>;
}

describe('buildSiteJsonLd', () => {
  it('includes Organization with sameAs (github + official url)', () => {
    const org = graphOf(buildSiteJsonLd(makeSite())).find(
      (n) => n['@type'] === 'Organization',
    );
    expect(org).toBeDefined();
    expect(org!.sameAs).toEqual([
      'https://github.com/owner/repo',
      'https://demo.example.com',
    ]);
  });

  it('includes WebSite SearchAction for sitelinks searchbox', () => {
    const website = graphOf(buildSiteJsonLd(makeSite())).find(
      (n) => n['@type'] === 'WebSite',
    );
    expect(website!.potentialAction).toMatchObject({
      '@type': 'SearchAction',
      'query-input': 'required name=search_term_string',
    });
    const target = (website!.potentialAction as Record<string, unknown>).target as Record<string, unknown>;
    expect(target.urlTemplate).toBe('https://demo.example.cn/search?q={search_term_string}');
  });

  it('omits sameAs when no github/official url', () => {
    const org = graphOf(
      buildSiteJsonLd(makeSite({ githubOwner: null, githubRepo: null, officialUrl: null })),
    ).find((n) => n['@type'] === 'Organization');
    expect(org!.sameAs).toBeUndefined();
  });

  it('ignores official url without protocol', () => {
    const org = graphOf(
      buildSiteJsonLd(makeSite({ githubOwner: null, githubRepo: null, officialUrl: 'demo.example.com' })),
    ).find((n) => n['@type'] === 'Organization');
    expect(org!.sameAs).toBeUndefined();
  });
});

describe('buildArticleJsonLd', () => {
  it('includes mainEntityOfPage', () => {
    const node = buildArticleJsonLd(
      makeSite(),
      { title: 'T', description: 'D', publishedAt: '2026-01-01' },
      'https://demo.example.cn/guides/x',
    );
    expect(node.mainEntityOfPage).toEqual({
      '@type': 'WebPage',
      '@id': 'https://demo.example.cn/guides/x',
    });
    expect(node.datePublished).toBe('2026-01-01');
  });
});
