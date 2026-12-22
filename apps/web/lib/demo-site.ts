import {
  DEFAULT_SETTINGS,
  SETTINGS_KEYS,
  type createPool,
  type releaseAssets,
  type releases,
} from '@cncopy/db';
import {
  DistributionStatus,
  DistributionType,
  normalizeHostname,
  PanProvider,
  ProjectVisibility,
  ReleaseSource,
  ReleaseStatus,
} from '@cncopy/shared';
import type { DistributionSummary } from '@cncopy/services';
import type { SiteContent } from '@cncopy/site-bundle';
import type { ResolvedSite } from '@cncopy/site-config';

/**
 * 内置示范测试站（Web 端开箱体验与冒烟测试用）。
 *
 * 生效条件：
 *  1. 系统设置 `web.demo_site_enabled` 开启（默认开启）；
 *  2. 数据库中尚未存在任何已上线（ACTIVE）的正式站点。
 *
 * 一旦后台上线任意正式站点，未知域名立即恢复严格 404 隔离，不影响多租户安全边界。
 */

export const DEMO_SITE_ID = 0;
export const DEMO_PROJECT_ID = 0;
export const DEMO_SITE_SLUG = 'cncopy-demo';

export function isDemoSite(site: { id: number } | null | undefined): boolean {
  return site?.id === DEMO_SITE_ID;
}

export function isDemoProjectId(projectId: number): boolean {
  return projectId === DEMO_PROJECT_ID;
}

/**
 * 判断当前是否应对未匹配 Host 回退展示内置示范测试站：
 * 仅当 `web.demo_site_enabled` 为开启且库内尚无 ACTIVE 正式站点时返回 true。
 */
export function shouldServeDemoSite(pool: ReturnType<typeof createPool>): boolean {
  try {
    const settingRow = pool
      .prepare<string[], { value: string }>('SELECT value FROM settings WHERE key = ? LIMIT 1')
      .get(SETTINGS_KEYS.WEB_DEMO_SITE_ENABLED);
    const raw = (settingRow?.value ?? DEFAULT_SETTINGS[SETTINGS_KEYS.WEB_DEMO_SITE_ENABLED])
      .trim()
      .toLowerCase();
    const enabled = raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on';
    if (!enabled) return false;

    const activeSite = pool
      .prepare<[], { ok: number }>("SELECT 1 AS ok FROM sites WHERE status = 'ACTIVE' LIMIT 1")
      .get();
    return !activeSite;
  } catch {
    return false;
  }
}

export function buildDemoSite(rawHost?: string | null): ResolvedSite {
  const domain = normalizeHostname(rawHost) || 'demo.local';
  return {
    id: DEMO_SITE_ID,
    projectId: DEMO_PROJECT_ID,
    slug: DEMO_SITE_SLUG,
    projectKey: DEMO_SITE_SLUG,
    projectName: 'CnCopy Demo',
    domain,
    downloadDomain: null,
    nameZh: 'CnCopy 示范中文站',
    brandName: 'CnCopy Demo',
    locale: 'zh-CN',
    logoUrl: null,
    githubVisibility: ProjectVisibility.PUBLIC,
    licenseName: 'MIT',
    officialUrl: 'https://github.com/602star/cncopy',
    docsUrl: 'https://github.com/602star/cncopy#readme',
    githubOwner: '602star',
    githubRepo: 'cncopy',
    announcement: {
      text: '当前为 Web 端示范测试网站（尚未上线正式站点）。请登录后台创建站点并绑定域名，上线后将自动切换为正式站点。',
    },
    theme: {},
    seo: {
      title: 'CnCopy 示范中文站 - 官方软件下载与版本更新',
      description: 'CnCopy 多站点中文软件分发平台内置示范测试网站，用于验证前台页面渲染、版本列表与多平台下载交互。',
    },
    analytics: {},
  };
}

export const DEMO_SITE_CONTENT: SiteContent = {
  home: {
    heroTitle: 'CnCopy 示范中文站',
    heroSubtitle: '安全、稳定的多平台软件分发与版本更新示范页。部署完成即可直接预览前台效果。',
    heroImage: '',
    features: [
      {
        title: '多站点独立隔离',
        body: '一套核心服务通过 HTTP Host 路由承载多个软件中文站，配置与内容互不干扰。',
        icon: 'rocket',
      },
      {
        title: '自动识别系统架构',
        body: '下载页自动归类 Windows、macOS、Linux 安装包与校验值，方便访客一键获取。',
        icon: 'download',
      },
      {
        title: 'GitHub Release 同步',
        body: '定时同步官方发布元数据与更新日志，保留完整历史版本与多渠道下载入口。',
        icon: 'refresh',
      },
      {
        title: '单文件 SQLite 架构',
        body: '无需额外数据库服务器，开箱即用，支持后台在线备份、还原与一键版本更新。',
        icon: 'database',
      },
      {
        title: '可定制主题与 SEO',
        body: '内置亮暗主题切换、sitemap、robots.txt、RSS 订阅与结构化数据输出。',
        icon: 'zap',
      },
      {
        title: '安全校验与分发',
        body: '支持 SHA-256 校验值展示、网盘分流与兑换码高速直链下载。',
        icon: 'shield',
      },
    ],
  },
  download: {
    intro: '以下为示范版本与多平台安装包数据，用于测试下载页布局、筛选与校验值复制功能。',
    notes: [
      '本页展示的是内置示范数据，下载按钮将跳转至项目官方 Release 页面。',
      '在后台创建正式项目与站点并绑定域名后，此处将自动展示真实同步的安装包。',
      '可在后台「系统设置 → 登录安全」随时关闭 Web 示范测试站。',
    ],
    purchaseUrl: '',
  },
  install: {
    intro: '以下为示范安装指引，演示安装教程页的排版效果。',
    steps: [
      {
        title: '选择对应系统安装包',
        body: '前往「下载」页面，根据你的操作系统（Windows / macOS / Linux）与芯片架构选择安装包。',
      },
      {
        title: '核对文件校验值',
        body: '下载完成后可比对页面提供的 SHA-256 摘要，确认文件完整未被篡改。',
      },
      {
        title: '安装并启动应用',
        body: 'Windows 运行安装向导；macOS 打开 DMG 拖入「应用程序」；Linux 赋予 AppImage 执行权限后启动。',
      },
    ],
  },
  faq: [
    {
      q: '为什么我打开 Web 端会看到这个示范网站？',
      a: '因为当前数据库中还没有已上线（ACTIVE）的正式站点，系统自动展示了内置示范站方便你测试 Web 端是否部署成功。',
    },
    {
      q: '如何替换成我自己的正式网站？',
      a: '登录管理后台（默认端口 3457，初始账号密码均为 admin），创建项目与站点、绑定你的域名并将站点状态设为「已上线」即可。',
    },
    {
      q: '上线正式站点后，未绑定的域名还会显示示范站吗？',
      a: '不会。只要后台存在任意已上线的正式站点，未绑定的域名或 IP 将恢复严格 404 隔离。',
    },
    {
      q: '如何手动关闭示范测试站？',
      a: '在后台「系统设置 → 登录安全」中将「Web 示范测试站」设为关闭并保存即可。',
    },
  ],
  about: {
    title: '关于示范站',
    intro: '这是 CnCopy 平台内置的 Web 端测试示范站点。',
    body: '你可以浏览首页、下载页、更新日志、安装指南与常见问题页面，确认容器网络、反向代理与静态资源加载一切正常。随后登录后台创建正式项目与站点，即可正式投入使用。',
  },
  privacy: {
    title: '隐私政策',
    intro: '示范站仅用于部署连通性与页面展示测试，不收集任何个人隐私信息。',
    body: '上线正式站点后，你可以在后台「站点内容」中编辑本站专属的隐私政策说明。',
  },
  contact: {
    title: '联系我们',
    intro: '如需配置正式站点联系方式，请在后台「站点内容」中填写邮箱或说明。',
    email: '',
    note: '本页为示范测试内容。',
  },
  articles: [],
  releaseSummaries: [
    {
      tag: 'v1.2.0',
      summary: '优化多平台下载筛选体验，完善暗色主题与移动端导航布局（示范版本）。',
    },
    {
      tag: 'v1.1.0',
      summary: '新增安装指南、常见问题与更新日志聚合展示（示范版本）。',
    },
  ],
};

interface DemoAssetSpec {
  id: number;
  releaseId: number;
  name: string;
  size: number;
  contentType: string;
  digest: string;
  url: string;
}

interface DemoReleaseSpec {
  id: number;
  tag: string;
  name: string;
  body: string;
  publishedAt: Date;
  prerelease: boolean;
}

const DEMO_RELEASE_URL = 'https://github.com/602star/cncopy/releases';

const DEMO_RELEASES: DemoReleaseSpec[] = [
  {
    id: 900102,
    tag: 'v1.2.0',
    name: 'v1.2.0 示范稳定版',
    body: [
      '### 新增与优化（示范更新日志）',
      '- 支持 Windows、macOS（Apple Silicon / Intel）、Linux 多架构安装包自动分类',
      '- 优化下载页 SHA-256 校验值一键复制与版本切换体验',
      '- 改进亮暗主题配色与移动端排版',
    ].join('\n'),
    publishedAt: new Date('2026-01-15T08:00:00.000Z'),
    prerelease: false,
  },
  {
    id: 900101,
    tag: 'v1.1.0',
    name: 'v1.1.0 初始示范版',
    body: [
      '### 初始功能（示范更新日志）',
      '- 提供软件首页、下载页、更新日志、安装指南与 FAQ 页面',
      '- 内置结构化数据与搜索引擎 sitemap 输出',
    ].join('\n'),
    publishedAt: new Date('2025-12-01T08:00:00.000Z'),
    prerelease: false,
  },
];

const DEMO_ASSETS: DemoAssetSpec[] = [
  {
    id: 900201,
    releaseId: 900102,
    name: 'CnCopy-Demo-1.2.0-win-x64-setup.exe',
    size: 48_234_496,
    contentType: 'application/vnd.microsoft.portable-executable',
    digest: 'sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    url: DEMO_RELEASE_URL,
  },
  {
    id: 900202,
    releaseId: 900102,
    name: 'CnCopy-Demo-1.2.0-macos-arm64.dmg',
    size: 52_428_800,
    contentType: 'application/x-apple-diskimage',
    digest: 'sha256:2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    url: DEMO_RELEASE_URL,
  },
  {
    id: 900203,
    releaseId: 900102,
    name: 'CnCopy-Demo-1.2.0-linux-x86_64.AppImage',
    size: 55_574_528,
    contentType: 'application/x-executable',
    digest: 'sha256:486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7',
    url: DEMO_RELEASE_URL,
  },
  {
    id: 900204,
    releaseId: 900101,
    name: 'CnCopy-Demo-1.1.0-win-x64-setup.exe',
    size: 46_137_344,
    contentType: 'application/vnd.microsoft.portable-executable',
    digest: 'sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
    url: DEMO_RELEASE_URL,
  },
  {
    id: 900205,
    releaseId: 900101,
    name: 'CnCopy-Demo-1.1.0-macos-arm64.dmg',
    size: 50_331_648,
    contentType: 'application/x-apple-diskimage',
    digest: 'sha256:60303ae22b998861bce3b28f33eec1be758a213c86c93c076dbe9f558c11c752',
    url: DEMO_RELEASE_URL,
  },
];

export function listDemoReleases(mode: 'summary' | 'latest' | 'changelog' = 'summary') {
  const list = DEMO_RELEASES.map((r) => ({
    id: r.id,
    tag: r.tag,
    name: r.name,
    ...(mode === 'changelog' ? { body: r.body } : {}),
    issueNote: null,
    publishedAt: r.publishedAt,
    prerelease: r.prerelease,
  }));
  return mode === 'latest' ? list.slice(0, 1) : list;
}

export function listDemoAssetNames(): string[] {
  return DEMO_ASSETS.map((a) => a.name);
}

export function listDemoReleaseDownloads(releaseId: number) {
  return DEMO_ASSETS.filter((a) => a.releaseId === releaseId).map((a) => ({
    id: a.id,
    release_id: a.releaseId,
    name: a.name,
    size: a.size,
    content_type: a.contentType,
    digest: a.digest,
  }));
}

export function getDemoReleaseByTag(tag: string): {
  release: typeof releases.$inferSelect;
  assets: Array<typeof releaseAssets.$inferSelect>;
} | null {
  const found = DEMO_RELEASES.find((r) => r.tag === tag);
  if (!found) return null;
  const now = found.publishedAt;
  const release: typeof releases.$inferSelect = {
    id: found.id,
    project_id: DEMO_PROJECT_ID,
    scheduled_at: null,
    visible_since: now,
    issue_note: null,
    awaiting_assets: false,
    upstream_missing: false,
    github_release_id: null,
    tag: found.tag,
    name: found.name,
    body: found.body,
    published_at: found.publishedAt,
    prerelease: found.prerelease,
    draft: false,
    status: ReleaseStatus.ACTIVE,
    source: ReleaseSource.GITHUB,
    created_at: now,
    updated_at: now,
  };
  const assets: Array<typeof releaseAssets.$inferSelect> = DEMO_ASSETS.filter(
    (a) => a.releaseId === found.id,
  ).map((a) => ({
    id: a.id,
    release_id: found.id,
    project_id: DEMO_PROJECT_ID,
    github_asset_id: null,
    name: a.name,
    size: a.size,
    content_type: a.contentType,
    digest: a.digest,
    browser_download_url: a.url,
    withdrawn: false,
    created_at: now,
    updated_at: now,
  }));
  return { release, assets };
}

export function getDemoDistributionsForAssets(assetIds: number[]): Map<number, DistributionSummary[]> {
  const map = new Map<number, DistributionSummary[]>();
  for (const id of assetIds) {
    const asset = DEMO_ASSETS.find((a) => a.id === id);
    if (!asset) continue;
    map.set(id, [
      {
        id: id + 10_000,
        assetId: id,
        type: DistributionType.GITHUB,
        provider: PanProvider.NONE,
        url: asset.url,
        accessCode: null,
        status: DistributionStatus.READY,
        sortOrder: 0,
      },
    ]);
  }
  return map;
}

export function getDemoGithubRedirectUrl(assetId: number): string | null {
  return DEMO_ASSETS.find((a) => a.id === assetId)?.url ?? null;
}

export function demoDownloadEntry() {
  const latest = DEMO_RELEASES[0]!;
  return {
    label: `下载 ${latest.tag}`,
    href: '/download?tag=' + encodeURIComponent(latest.tag),
    available: true,
  };
}
