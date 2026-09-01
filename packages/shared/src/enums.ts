/**
 * 状态枚举基线(依据 V1_IMPLEMENTATION_PLAN.md §30)。
 *
 * 约定:每个枚举同时导出:
 *  - `XxxStatus` 常量对象(as const),用于运行时取值;
 *  - `XxxStatus` 字符串联合类型;
 *  - 部分枚举的 `XXX_STATUS_VALUES` 值数组,供 Zod 运行时校验使用。
 */

export const ProjectStatus = {
  ACTIVE: 'ACTIVE',
  DISABLED: 'DISABLED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type ProjectStatus = (typeof ProjectStatus)[keyof typeof ProjectStatus];
export const PROJECT_STATUS_VALUES = Object.values(ProjectStatus);

/** 项目可见性(依据 V1_IMPLEMENTATION_PLAN.md §10)。 */
export const ProjectVisibility = {
  PUBLIC: 'PUBLIC',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  DISABLED: 'DISABLED',
} as const;
export type ProjectVisibility = (typeof ProjectVisibility)[keyof typeof ProjectVisibility];
export const PROJECT_VISIBILITY_VALUES = Object.values(ProjectVisibility);

/** 私有仓源码访问方式(依据 V1_IMPLEMENTATION_PLAN.md §10)。 */
export const SourceAuthMode = {
  NONE: 'NONE',
  GITHUB_TOKEN: 'GITHUB_TOKEN',
  GITHUB_APP: 'GITHUB_APP',
} as const;
export type SourceAuthMode = (typeof SourceAuthMode)[keyof typeof SourceAuthMode];
export const SOURCE_AUTH_MODE_VALUES = Object.values(SourceAuthMode);

export const SiteStatus = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  DISABLED: 'DISABLED',
} as const;
export type SiteStatus = (typeof SiteStatus)[keyof typeof SiteStatus];
export const SITE_STATUS_VALUES = Object.values(SiteStatus);

export const ReleaseStatus = {
  ACTIVE: 'ACTIVE',
  PRERELEASE: 'PRERELEASE',
  DRAFT: 'DRAFT',
  SUSPECTED_REMOVED: 'SUSPECTED_REMOVED',
  REMOVED: 'REMOVED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type ReleaseStatus = (typeof ReleaseStatus)[keyof typeof ReleaseStatus];
export const RELEASE_STATUS_VALUES = Object.values(ReleaseStatus);

/** Release 来源(依据手动上传功能设计):GitHub 同步 or 后台手动上传。 */
export const ReleaseSource = {
  GITHUB: 'GITHUB',
  MANUAL: 'MANUAL',
} as const;
export type ReleaseSource = (typeof ReleaseSource)[keyof typeof ReleaseSource];
export const RELEASE_SOURCE_VALUES = Object.values(ReleaseSource);

export const DistributionStatus = {
  PENDING: 'PENDING',
  READY: 'READY',
  AUTH_REQUIRED: 'AUTH_REQUIRED',
  INVALID: 'INVALID',
  DISABLED: 'DISABLED',
} as const;
export type DistributionStatus = (typeof DistributionStatus)[keyof typeof DistributionStatus];

// 注意:Cache 状态属于 Download Node 本地 SQLite,不属于控制库 schema。
// 此处仅作为业务语义常量保留。
export const CacheStatus = {
  MISS: 'MISS',
  FETCHING: 'FETCHING',
  PARTIAL: 'PARTIAL',
  READY: 'READY',
  EXPIRED: 'EXPIRED',
  INVALID: 'INVALID',
} as const;
export type CacheStatus = (typeof CacheStatus)[keyof typeof CacheStatus];

export const TicketStatus = {
  ACTIVE: 'ACTIVE',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED',
} as const;
export type TicketStatus = (typeof TicketStatus)[keyof typeof TicketStatus];

/** Host 类型(依据 V1_IMPLEMENTATION_PLAN.md §3.1)。 */
export const HostType = {
  PRIMARY: 'PRIMARY',
  ALIAS: 'ALIAS',
  DOWNLOAD: 'DOWNLOAD',
} as const;
export type HostType = (typeof HostType)[keyof typeof HostType];
export const HOST_TYPE_VALUES = Object.values(HostType);

/** 平台级 Host 类型,不属于租户 site_hosts。 */
export const PlatformHostType = {
  ADMIN: 'ADMIN',
  ANALYTICS: 'ANALYTICS',
  INTERNAL: 'INTERNAL',
} as const;
export type PlatformHostType = (typeof PlatformHostType)[keyof typeof PlatformHostType];

/** Distribution 渠道类型(依据 V1_IMPLEMENTATION_PLAN.md §20.1)。 */
export const DistributionType = {
  GITHUB: 'GITHUB',
  PAN: 'PAN',
  DIRECT: 'DIRECT',
  UPLOAD: 'UPLOAD',
} as const;
export type DistributionType = (typeof DistributionType)[keyof typeof DistributionType];

/** 网盘(PAN)供应商。 */
export const PanProvider = {
  NONE: 'NONE',
  QUARK: 'QUARK',
  BAIDU: 'BAIDU',
  ALIYUN: 'ALIYUN',
  UC: 'UC',
  GUANGYA: 'GUANGYA',
  XUNLEI: 'XUNLEI',
  WUKONG: 'WUKONG',
  TERABOX: 'TERABOX',
  OTHER: 'OTHER',
} as const;
export type PanProvider = (typeof PanProvider)[keyof typeof PanProvider];
export const PAN_PROVIDER_VALUES = Object.values(PanProvider);

/** 网盘供应商 → 中文展示名(前后台共用,避免标签漂移)。 */
export const PAN_PROVIDER_LABELS: Record<PanProvider, string> = {
  [PanProvider.NONE]: '网盘',
  [PanProvider.QUARK]: '夸克网盘',
  [PanProvider.BAIDU]: '百度网盘',
  [PanProvider.ALIYUN]: '阿里云盘',
  [PanProvider.UC]: 'UC网盘',
  [PanProvider.GUANGYA]: '光鸭云盘',
  [PanProvider.XUNLEI]: '迅雷网盘',
  [PanProvider.WUKONG]: '悟空网盘',
  [PanProvider.TERABOX]: '百度网盘国际版',
  [PanProvider.OTHER]: '其他网盘',
};

/** 兑换码授权范围(依据 V1_IMPLEMENTATION_PLAN.md §21.1)。 */
export const RedeemScopeType = {
  SITE: 'site',
  RELEASE: 'release',
  ASSET: 'asset',
  PRODUCT: 'product',
} as const;
export type RedeemScopeType = (typeof RedeemScopeType)[keyof typeof RedeemScopeType];
export const REDEEM_SCOPE_TYPE_VALUES = Object.values(RedeemScopeType);

/** 标准广告位 key(依据 V1_IMPLEMENTATION_PLAN.md §24.4)。 */
export const AdSlotKey = {
  HOME_AFTER_HERO: 'HOME_AFTER_HERO',
  HOME_BEFORE_DOWNLOAD: 'HOME_BEFORE_DOWNLOAD',
  DOWNLOAD_TOP: 'DOWNLOAD_TOP',
  DOWNLOAD_AFTER_CHANNELS: 'DOWNLOAD_AFTER_CHANNELS',
  RELEASE_AFTER_INFO: 'RELEASE_AFTER_INFO',
  RELEASE_SIDEBAR: 'RELEASE_SIDEBAR',
  FOOTER_PROMO: 'FOOTER_PROMO',
  FOOTER_SPONSORS: 'FOOTER_SPONSORS',
  POPUP: 'POPUP',
} as const;
export type AdSlotKey = (typeof AdSlotKey)[keyof typeof AdSlotKey];
export const AD_SLOT_KEY_VALUES = Object.values(AdSlotKey);

/**
 * 广告位形态(参考 IAB 标准广告尺寸 + 赞助商墙形态):
 * - banner: 横向横幅(区块间/页头),单广告,728×90 leaderboard;
 * - skyscraper: 侧栏竖版,可竖排多个,160×600 / 300×250;
 * - sponsors: 赞助商墙(logo 网格),多个,常用于页脚;
 * - popup: 弹窗,单广告,客户端延时 + 频控。
 */
export const AdSlotFormat = {
  BANNER: 'banner',
  SKYSCRAPER: 'skyscraper',
  SPONSORS: 'sponsors',
  POPUP: 'popup',
} as const;
export type AdSlotFormat = (typeof AdSlotFormat)[keyof typeof AdSlotFormat];
export const AD_SLOT_FORMAT_VALUES = Object.values(AdSlotFormat);
